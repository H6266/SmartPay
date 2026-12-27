import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { DecodedIdToken } from "firebase-admin/auth";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  approvalPolicies,
  fraudRules,
  merchantMemberships,
  merchants,
  teamInvitations,
  users,
} from "../db/schema.ts";
import { adminAuth } from "../lib/firebase-admin.ts";
import { getScopesForRole, type EraRole, type EraScope } from "../lib/roles.ts";

export interface AuthenticatedContext {
  userId: string;
  firebaseUid: string;
  email: string;
  displayName: string;
  memberships: Array<{
    merchantId: string;
    merchantName: string;
    role: EraRole;
    environment: "sandbox" | "live";
  }>;
  selectedMerchantId: string;
  selectedRole: EraRole;
  scopes: EraScope[];
  environment: "sandbox" | "live";
  csrfToken: string;
}

export interface AuthRequest extends Request {
  decodedToken?: DecodedIdToken;
  eraAuth?: AuthenticatedContext;
}

async function seedNewMerchantDefaults(merchantId: string): Promise<void> {
  const existingRules = await db
    .select({ id: fraudRules.id })
    .from(fraudRules)
    .where(eq(fraudRules.merchantId, merchantId))
    .limit(1);

  if (existingRules.length === 0) {
    await db.insert(fraudRules).values([
      {
        id: crypto.randomUUID(),
        merchantId,
        name: "High-value transaction review",
        description: "Flag single payments above 500,000 minor units for manual risk review.",
        ruleType: "amount_gt",
        operator: "gt",
        valueText: "500000",
        currency: null,
        weight: 45,
        actionOverride: "review",
        active: true,
      },
      {
        id: crypto.randomUUID(),
        merchantId,
        name: "Customer hourly velocity guard",
        description: "Add risk score when the same customer submits more than 5 payments within 1 hour.",
        ruleType: "velocity_1h_count",
        operator: "gt",
        valueText: "5",
        currency: null,
        weight: 45,
        actionOverride: null,
        active: true,
      },
      {
        id: crypto.randomUUID(),
        merchantId,
        name: "Repeat failure protection",
        description: "Decline payments after 3+ failed attempts from the same customer in 30 minutes.",
        ruleType: "recent_failures_gt",
        operator: "gte",
        valueText: "3",
        currency: null,
        weight: 80,
        actionOverride: "decline",
        active: true,
      },
      {
        id: crypto.randomUUID(),
        merchantId,
        name: "Blocked test risk domain",
        description: "Decline transactions using known disposable fraud test addresses.",
        ruleType: "email_blocked",
        operator: "contains",
        valueText: "@fraud.invalid",
        currency: null,
        weight: 100,
        actionOverride: "decline",
        active: true,
      },
    ]);
  }

  const existingPolicies = await db
    .select({ id: approvalPolicies.id })
    .from(approvalPolicies)
    .where(eq(approvalPolicies.merchantId, merchantId))
    .limit(1);

  if (existingPolicies.length === 0) {
    await db
      .insert(approvalPolicies)
      .values([
        {
          id: crypto.randomUUID(),
          merchantId,
          actionType: "refund",
          currency: "USD",
          thresholdMinor: 50000,
          requiredApprovers: 1,
          active: true,
        },
        {
          id: crypto.randomUUID(),
          merchantId,
          actionType: "transfer",
          currency: "GHS",
          thresholdMinor: 250000,
          requiredApprovers: 1,
          active: true,
        },
      ])
      .onConflictDoNothing();
  }
}

export async function syncUserAndMemberships(
  decoded: DecodedIdToken,
  requestedMerchantId?: string
): Promise<AuthenticatedContext> {
  const uid = decoded.uid;
  const email = (decoded.email ?? "").trim().toLowerCase();
  if (!email) {
    throw new Error("Verified email address is required.");
  }
  const displayName =
    typeof decoded.name === "string" && decoded.name.trim().length > 0
      ? decoded.name.trim()
      : email.split("@")[0] ?? "ERA User";

  const [userRow] = await db
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      uid,
      email,
      displayName,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        displayName,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Auto-accept any pending team invitations matching the verified email.
  const pendingInvites = await db
    .select()
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.email, email),
        eq(teamInvitations.status, "pending")
      )
    );

  for (const invite of pendingInvites) {
    if (invite.expiresAt.getTime() > Date.now()) {
      await db
        .insert(merchantMemberships)
        .values({
          id: crypto.randomUUID(),
          merchantId: invite.merchantId,
          userId: userRow.id,
          email,
          role: invite.role,
          status: "active",
        })
        .onConflictDoNothing();
      await db
        .update(teamInvitations)
        .set({ status: "accepted" })
        .where(eq(teamInvitations.id, invite.id));
    }
  }

  let membershipRows = await db
    .select({
      merchantId: merchantMemberships.merchantId,
      role: merchantMemberships.role,
      merchantName: merchants.name,
      environment: merchants.environment,
    })
    .from(merchantMemberships)
    .innerJoin(merchants, eq(merchantMemberships.merchantId, merchants.id))
    .where(
      and(
        eq(merchantMemberships.userId, userRow.id),
        eq(merchantMemberships.status, "active")
      )
    );

  // Provision an initial isolated merchant workspace on first sign-in.
  if (membershipRows.length === 0) {
    const merchantId = `mch_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const defaultName = `${displayName}'s Business`;
    await db.insert(merchants).values({
      id: merchantId,
      name: defaultName,
      country: "GH",
      businessType: "registered_company",
      environment: "sandbox",
      createdByUid: uid,
    });
    await db.insert(merchantMemberships).values({
      id: crypto.randomUUID(),
      merchantId,
      userId: userRow.id,
      email,
      role: "owner",
      status: "active",
    });
    await seedNewMerchantDefaults(merchantId);

    membershipRows = [
      {
        merchantId,
        role: "owner",
        merchantName: defaultName,
        environment: "sandbox",
      },
    ];
  } else {
    // Ensure seeded rules/policies exist for the active workspace without overwriting customizations.
    await seedNewMerchantDefaults(membershipRows[0].merchantId);
  }

  const memberships = membershipRows.map((row) => ({
    merchantId: row.merchantId,
    merchantName: row.merchantName,
    role: (row.role as EraRole) || "viewer",
    environment: (row.environment === "live" ? "live" : "sandbox") as
      | "sandbox"
      | "live",
  }));

  const selected =
    (requestedMerchantId
      ? memberships.find((m) => m.merchantId === requestedMerchantId)
      : undefined) ?? memberships[0];

  const csrfToken = crypto
    .createHash("sha256")
    .update(`${uid}:${selected.merchantId}`)
    .digest("hex")
    .slice(0, 32);

  return {
    userId: userRow.id,
    firebaseUid: uid,
    email,
    displayName,
    memberships,
    selectedMerchantId: selected.merchantId,
    selectedRole: selected.role,
    scopes: getScopesForRole(selected.role),
    environment: selected.environment,
    csrfToken,
  };
}

export async function requireFirebaseAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      error: "unauthorized",
      message: "Sign in with Google to access your ERA workspace.",
    });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({ error: "unauthorized", message: "Missing ID token." });
    return;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (err) {
    console.error("Firebase ID token verification failed:", err);
    res.status(401).json({
      error: "unauthorized",
      message: "Your session has expired. Please sign in again.",
    });
    return;
  }

  try {
    const requestedMerchant =
      typeof req.headers["x-merchant-id"] === "string"
        ? req.headers["x-merchant-id"].trim()
        : undefined;
    req.decodedToken = decoded;
    req.eraAuth = await syncUserAndMemberships(decoded, requestedMerchant);
    next();
  } catch (err) {
    console.error("Database auth sync failed:", err);
    res.status(500).json({
      error: "internal_error",
      message: "Unable to load your workspace right now. Please try again.",
    });
  }
}

export function requireScope(scope: EraScope) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.eraAuth;
    if (!ctx) {
      res.status(401).json({ error: "unauthorized", message: "Authentication required." });
      return;
    }
    if (!ctx.scopes.includes(scope)) {
      res.status(403).json({
        error: "forbidden",
        message: `Your role (${ctx.selectedRole}) does not grant ${scope}.`,
      });
      return;
    }
    next();
  };
}
