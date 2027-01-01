import crypto from "node:crypto";
import type { NextFunction, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, isDatabaseConfigured, isDatabaseUnavailableError } from "../db/index.ts";
import { apiKeys, merchantIpAllowlist, merchants } from "../db/schema.ts";
import { matchesCidrOrIp, normalizeClientIp, sha256Hex } from "../lib/crypto-vault.ts";
import { type EraRole, type EraScope } from "../lib/roles.ts";
import {
  requireFirebaseAuth,
  type AuthenticatedContext,
  type AuthRequest,
} from "./auth.ts";

export interface ApiKeyAuthInfo {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  expiresAt: string | null;
}

export interface DeveloperAuthRequest extends AuthRequest {
  apiKeyAuth?: ApiKeyAuthInfo;
  authMode?: "api_key" | "firebase_session";
}

function constantTimeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractApiKeyCandidate(req: DeveloperAuthRequest): string | null {
  const headerKey = req.headers["x-api-key"];
  if (typeof headerKey === "string" && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token.startsWith("era_") || token.startsWith("sp_")) {
      return token;
    }
  }
  return null;
}

function parseScopes(scopesJson: string): EraScope[] {
  try {
    const parsed = JSON.parse(scopesJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is EraScope => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

/**
 * Authenticates external /v1 requests using a scoped SmartPay API key
 * (Authorization: Bearer era_... or X-API-Key: era_...).
 * Also accepts an authenticated Firebase session token so the in-portal
 * Developer API Explorer can test live endpoints securely without persisting keys.
 */
export async function requireApiKeyOrFirebaseAuth(
  req: DeveloperAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const candidate = extractApiKeyCandidate(req);

  if (!candidate) {
    // Fall back to Firebase ID token verification for interactive portal callers.
    req.authMode = "firebase_session";
    await requireFirebaseAuth(req, res, next);
    return;
  }

  if (!isDatabaseConfigured) {
    res.status(503).json({
      error: "database_unavailable",
      message: "API database is currently unavailable. Please retry shortly.",
    });
    return;
  }

  try {
    const keyHash = sha256Hex(candidate);
    const [keyRow] = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, keyHash))
      .limit(1);

    if (!keyRow || !constantTimeHexEquals(keyRow.keyHash, keyHash)) {
      res.status(401).json({
        error: "invalid_api_key",
        message: "The provided API key is invalid.",
      });
      return;
    }

    if (keyRow.status !== "active" || keyRow.revokedAt) {
      res.status(401).json({
        error: "api_key_revoked",
        message: "This API key has been revoked. Generate or rotate a new key in the Developer Portal.",
      });
      return;
    }

    if (keyRow.expiresAt && keyRow.expiresAt.getTime() <= Date.now()) {
      res.status(401).json({
        error: "api_key_expired",
        message: "This API key has expired. Rotate or create a new API key to continue.",
      });
      return;
    }

    const [merchant] = await db
      .select({
        id: merchants.id,
        name: merchants.name,
        environment: merchants.environment,
      })
      .from(merchants)
      .where(eq(merchants.id, keyRow.merchantId))
      .limit(1);

    if (!merchant) {
      res.status(401).json({
        error: "merchant_not_found",
        message: "The merchant workspace for this API key no longer exists.",
      });
      return;
    }

    const clientIp = normalizeClientIp(req.ip || req.socket.remoteAddress);
    const allowlistRows = await db
      .select()
      .from(merchantIpAllowlist)
      .where(
        and(
          eq(merchantIpAllowlist.merchantId, merchant.id),
          eq(merchantIpAllowlist.active, true)
        )
      );

    if (
      allowlistRows.length > 0 &&
      !allowlistRows.some((row) => matchesCidrOrIp(clientIp, row.cidrOrIp))
    ) {
      res.status(403).json({
        error: "ip_not_allowlisted",
        message: `Access denied: source IP (${clientIp}) is not on this workspace's allowlist.`,
      });
      return;
    }

    const scopes = parseScopes(keyRow.scopesJson);
    const environment: "sandbox" | "live" =
      merchant.environment === "live" ? "live" : "sandbox";
    const correlationId =
      req.correlationId ||
      (typeof req.headers["x-correlation-id"] === "string" &&
        req.headers["x-correlation-id"].trim()) ||
      `cor_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    const ctx: AuthenticatedContext = {
      userId: `api_key:${keyRow.id}`,
      firebaseUid: `api_key:${keyRow.id}`,
      email: `api-key+${keyRow.prefix}@smartpay.local`,
      displayName: keyRow.name,
      memberships: [
        {
          merchantId: merchant.id,
          merchantName: merchant.name,
          role: "developer" as EraRole,
          environment,
        },
      ],
      selectedMerchantId: merchant.id,
      selectedRole: "developer" as EraRole,
      scopes,
      environment,
      csrfToken: "",
      sessionId: `key_${keyRow.id}`,
      clientIp,
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 240),
      correlationId,
    };

    req.eraAuth = ctx;
    req.authMode = "api_key";
    req.apiKeyAuth = {
      id: keyRow.id,
      name: keyRow.name,
      prefix: keyRow.prefix,
      scopes,
      expiresAt: keyRow.expiresAt ? keyRow.expiresAt.toISOString() : null,
    };

    // Debounced lastUsedAt update (>60s) to avoid write amplification on bursts.
    if (!keyRow.lastUsedAt || Date.now() - keyRow.lastUsedAt.getTime() > 60_000) {
      void db
        .update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(apiKeys.id, keyRow.id))
        .catch(() => {});
    }

    next();
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      res.status(503).json({
        error: "database_unavailable",
        message: "API database is currently unavailable. Please retry shortly.",
      });
      return;
    }
    console.error("API key authentication failed:", err);
    res.status(500).json({
      error: "internal_error",
      message: "Unable to verify API credentials right now.",
    });
  }
}

export function requireApiScope(scope: EraScope | EraScope[]) {
  const required = Array.isArray(scope) ? scope : [scope];
  return (req: DeveloperAuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.eraAuth;
    if (!ctx) {
      res.status(401).json({
        error: "unauthorized",
        message: "Provide a valid API key or sign-in token.",
      });
      return;
    }
    const allowed = required.some((s) => ctx.scopes.includes(s));
    if (!allowed) {
      res.status(403).json({
        error: "insufficient_scope",
        message: `This credential requires one of the following scopes: ${required.join(", ")}.`,
        requiredScopes: required,
      });
      return;
    }
    next();
  };
}
