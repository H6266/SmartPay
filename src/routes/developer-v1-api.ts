import crypto from "node:crypto";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z, ZodError } from "zod";
import { db, isDatabaseConfigured, isDatabaseUnavailableError } from "../db/index.ts";
import {
  apiAuditEvents,
  chargebacks,
  checkoutSessions,
  customers,
  fraudEvaluations,
  invoiceItems,
  invoices,
  ledgerEntries,
  merchantBalances,
  paymentLinks,
  refunds,
  settlementBatches,
  transactions,
  transfers,
  webhookDeliveries,
  webhookEndpoints,
} from "../db/schema.ts";
import {
  EraHttpError,
  executePaymentAtomically,
  requestOrExecuteRefundAtomically,
  requestOrExecuteTransferAtomically,
} from "../lib/atomic-ledger.ts";
import { appendAuditEvent } from "../lib/audit-chain.ts";
import { buildOpenApiSpec, DEVELOPER_API_ENDPOINTS } from "../lib/openapi-spec.ts";
import {
  FX_RATES_PER_USD,
  getRailCatalogWithStatus,
  quoteFxConversion,
  SUPPORTED_CURRENCIES,
  SUPPORTED_METHODS,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "../lib/roles.ts";
import {
  requireApiKeyOrFirebaseAuth,
  requireApiScope,
  type DeveloperAuthRequest,
} from "../middleware/api-key-auth.ts";

export const developerV1Router: Router = Router();

function wrap(
  handler: (req: DeveloperAuthRequest, res: Response) => Promise<void>
) {
  return (req: DeveloperAuthRequest, res: Response, next: NextFunction): void => {
    void handler(req, res).catch(next);
  };
}

function getIdempotencyKey(req: DeveloperAuthRequest, fallback?: string): string | undefined {
  const headerVal = req.headers["idempotency-key"];
  if (typeof headerVal === "string" && headerVal.trim()) {
    return headerVal.trim().slice(0, 128);
  }
  return fallback?.trim() ? fallback.trim().slice(0, 128) : undefined;
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    if (host === "::1" || host === "0.0.0.0" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseLimit(value: unknown, defaultLimit: number, maxLimit: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return defaultLimit;
  return Math.max(1, Math.min(maxLimit, Math.floor(n)));
}

function parseOffset(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

function getBaseUrl(req: Request): string {
  const protocol = req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const host = req.get("host") || "localhost:3000";
  return `${protocol}://${host}`;
}

function signWebhookPayload(payload: string, secret: string, timestamp: number): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

function verifyWebhookSignature(input: {
  payload: string;
  signatureHeader: string;
  secret: string;
  toleranceSeconds: number;
}): { valid: boolean; reason?: string; timestamp?: number } {
  const parts = input.signatureHeader
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === "t" && /^\d+$/.test(val)) {
      timestamp = Number(val);
    } else if (key === "v1" && /^[a-f0-9]+$/i.test(val)) {
      signatures.push(val.toLowerCase());
    }
  }

  if (timestamp === null || signatures.length === 0) {
    return { valid: false, reason: "malformed_header" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (input.toleranceSeconds > 0 && Math.abs(nowSec - timestamp) > input.toleranceSeconds) {
    return { valid: false, reason: "timestamp_out_of_tolerance", timestamp };
  }

  const expected = crypto
    .createHmac("sha256", input.secret)
    .update(`${timestamp}.${input.payload}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");

  for (const sig of signatures) {
    const sigBuf = Buffer.from(sig, "hex");
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return { valid: true, timestamp };
    }
  }

  return { valid: false, reason: "signature_mismatch", timestamp };
}

function serializeTransaction(row: typeof transactions.$inferSelect) {
  return {
    id: row.id,
    merchantId: row.merchantId,
    customerId: row.customerId,
    checkoutSessionId: row.checkoutSessionId,
    paymentLinkId: row.paymentLinkId,
    invoiceId: row.invoiceId,
    amountMinor: Number(row.amountMinor),
    refundedAmountMinor: Number(row.refundedAmountMinor),
    currency: row.currency,
    paymentMethod: row.paymentMethod,
    provider: row.provider,
    providerReference: row.providerReference,
    status: row.status,
    fraudScore: row.fraudScore,
    fraudDecision: row.fraudDecision,
    description: row.description,
    customerEmail: row.customerEmail,
    customerCountry: row.customerCountry,
    failureReason: row.failureReason,
    authorizedAt: row.authorizedAt?.toISOString() ?? null,
    capturedAt: row.capturedAt?.toISOString() ?? null,
    settledAt: row.settledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/* ------------------------------------------------------------------ */
/* Public Discovery & OpenAPI Specification                           */
/* ------------------------------------------------------------------ */

developerV1Router.get("/", (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  res.json({
    name: "SmartPay Developer API",
    version: "1.0.0",
    status: "operational",
    baseUrl: `${baseUrl}/v1`,
    openapiUrl: `${baseUrl}/v1/openapi.json`,
    authentication: {
      apiKeyBearer: "Authorization: Bearer era_test_...",
      apiKeyHeader: "X-API-Key: era_test_...",
      idempotencyHeader: "Idempotency-Key: <unique-string>",
    },
    endpointCount: DEVELOPER_API_ENDPOINTS.length,
    endpoints: DEVELOPER_API_ENDPOINTS.map((ep) => ({
      id: ep.id,
      group: ep.group,
      method: ep.method,
      path: ep.path,
      summary: ep.summary,
      auth: ep.auth,
      scopes: ep.scopes,
    })),
  });
});

developerV1Router.get("/openapi.json", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(buildOpenApiSpec(getBaseUrl(req)));
});

developerV1Router.get("/payment-methods", (_req: Request, res: Response) => {
  res.json({
    currencies: SUPPORTED_CURRENCIES,
    fxReferencePerUsd: FX_RATES_PER_USD,
    rails: getRailCatalogWithStatus(),
  });
});

// Pure cryptographic verification helper (public so developers can test signature logic easily)
developerV1Router.post(
  "/webhooks/verify-signature",
  wrap(async (req, res) => {
    const body = z
      .object({
        payload: z.string().min(1).max(200_000),
        signatureHeader: z.string().min(1).max(1024),
        secret: z.string().min(1).max(512),
        toleranceSeconds: z.number().int().min(0).max(86_400).optional(),
      })
      .parse(req.body);

    const verification = verifyWebhookSignature({
      payload: body.payload,
      signatureHeader: body.signatureHeader,
      secret: body.secret,
      toleranceSeconds: body.toleranceSeconds ?? 300,
    });
    res.json(verification);
  })
);

/* ------------------------------------------------------------------ */
/* Account, Balances & FX Quotes                                      */
/* ------------------------------------------------------------------ */

developerV1Router.get(
  "/account",
  requireApiKeyOrFirebaseAuth,
  requireApiScope(["payments:read", "identity:read", "api_keys:read"]),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const membership = ctx.memberships.find((m) => m.merchantId === ctx.selectedMerchantId);
    res.json({
      merchantId: ctx.selectedMerchantId,
      merchantName: membership?.merchantName ?? "SmartPay Merchant",
      environment: ctx.environment,
      authMode: req.authMode ?? "api_key",
      scopes: ctx.scopes,
      apiKey: req.apiKeyAuth ?? null,
    });
  })
);

developerV1Router.get(
  "/balances",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(merchantBalances)
      .where(eq(merchantBalances.merchantId, ctx.selectedMerchantId));
    res.json({
      merchantId: ctx.selectedMerchantId,
      balances: rows.map((row) => ({
        currency: row.currency,
        availableMinor: Number(row.availableMinor),
        pendingMinor: Number(row.pendingMinor),
        reservedMinor: Number(row.reservedMinor),
        settledMinor: Number(row.settledMinor),
        refundedMinor: Number(row.refundedMinor),
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  })
);

developerV1Router.get(
  "/fx/quote",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const query = z
      .object({
        from: z.enum(SUPPORTED_CURRENCIES),
        to: z.enum(SUPPORTED_CURRENCIES),
        amountMinor: z.coerce.number().int().positive().max(1_000_000_000_000),
      })
      .parse(req.query);

    const quote = quoteFxConversion(query.from, query.to, query.amountMinor);
    res.json({
      fromCurrency: query.from,
      toCurrency: query.to,
      sourceAmountMinor: query.amountMinor,
      indicativeRate: quote.rate,
      spreadBps: query.from === query.to ? 0 : 50,
      feeMinor: quote.feeMinor,
      targetAmountMinor: quote.targetAmountMinor,
      disclaimer: "Indicative reference rate only; final execution uses live rail settlement rates.",
      quotedAt: new Date().toISOString(),
    });
  })
);

/* ------------------------------------------------------------------ */
/* Payments                                                           */
/* ------------------------------------------------------------------ */

developerV1Router.post(
  "/payments",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        amountMinor: z.number().int().positive().max(100_000_000_000),
        currency: z.enum(SUPPORTED_CURRENCIES),
        paymentMethod: z.enum(SUPPORTED_METHODS),
        description: z.string().trim().max(240).optional(),
        customerId: z.string().trim().max(120).optional(),
        customerEmail: z.string().trim().email().max(320).optional(),
        customerCountry: z.string().trim().min(2).max(2).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(req.body);

    const idempotencyKey =
      getIdempotencyKey(req, body.idempotencyKey) ?? `v1pay_${crypto.randomUUID()}`;

    const outcome = await executePaymentAtomically({
      merchantId: ctx.selectedMerchantId,
      amountMinor: body.amountMinor,
      currency: body.currency as SupportedCurrency,
      paymentMethod: body.paymentMethod as SupportedPaymentMethod,
      description: body.description,
      customerId: body.customerId,
      customerEmail: body.customerEmail,
      customerCountry: body.customerCountry?.toUpperCase(),
      idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      path: "/v1/payments",
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      correlationId: ctx.correlationId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      actorRole: ctx.selectedRole,
      actorIp: ctx.clientIp,
      userAgent: ctx.userAgent,
      sessionId: ctx.sessionId,
      action: "api.v1.payment_created",
      resourceType: "transaction",
      resourceId: String((outcome.body as { transaction?: { id?: string } }).transaction?.id ?? ""),
      summary: `Created payment via /v1/payments (${body.amountMinor} ${body.currency}, ${body.paymentMethod}).`,
      afterState: { amountMinor: body.amountMinor, currency: body.currency, paymentMethod: body.paymentMethod },
    }).catch(() => {});

    res.status(outcome.statusCode).json(outcome.body);
  })
);

developerV1Router.get(
  "/payments",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 25, 100);
    const offset = parseOffset(req.query.offset);
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const currency = typeof req.query.currency === "string" ? req.query.currency.trim().toUpperCase() : "";
    const paymentMethod = typeof req.query.paymentMethod === "string" ? req.query.paymentMethod.trim() : "";
    const customerEmail = typeof req.query.customerEmail === "string" ? req.query.customerEmail.trim() : "";

    const conditions = [eq(transactions.merchantId, ctx.selectedMerchantId)];
    if (status) conditions.push(eq(transactions.status, status));
    if (currency) conditions.push(eq(transactions.currency, currency));
    if (paymentMethod) conditions.push(eq(transactions.paymentMethod, paymentMethod));
    if (customerEmail) conditions.push(ilike(transactions.customerEmail, `%${customerEmail}%`));

    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
      .limit(limit + 1)
      .offset(offset);

    const hasMore = rows.length > limit;
    const data = rows.slice(0, limit).map(serializeTransaction);

    res.json({
      data,
      pagination: {
        limit,
        offset,
        hasMore,
        nextOffset: hasMore ? offset + limit : null,
      },
    });
  })
);

developerV1Router.get(
  "/payments/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [txn] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!txn) throw new EraHttpError(404, "not_found", "Payment not found.");

    const [entries, evaluations] = await Promise.all([
      db
        .select()
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.transactionId, id),
            eq(ledgerEntries.merchantId, ctx.selectedMerchantId)
          )
        )
        .orderBy(desc(ledgerEntries.createdAt)),
      db
        .select()
        .from(fraudEvaluations)
        .where(
          and(
            eq(fraudEvaluations.transactionId, id),
            eq(fraudEvaluations.merchantId, ctx.selectedMerchantId)
          )
        )
        .orderBy(desc(fraudEvaluations.createdAt))
        .limit(5),
    ]);

    res.json({
      payment: serializeTransaction(txn),
      ledgerEntries: entries.map((e) => ({
        id: e.id,
        account: e.account,
        debitMinor: Number(e.debitMinor),
        creditMinor: Number(e.creditMinor),
        currency: e.currency,
        reference: e.reference,
        postingReference: e.postingReference,
        createdAt: e.createdAt.toISOString(),
      })),
      riskEvaluations: evaluations.map((ev) => ({
        id: ev.id,
        score: ev.score,
        decision: ev.decision,
        triggeredRules: safeJsonParse<unknown[]>(ev.triggeredRulesJson, []),
        resolvedAt: ev.resolvedAt?.toISOString() ?? null,
        createdAt: ev.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.post(
  "/payments/:id/cancel",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({ reason: z.string().trim().max(240).optional() })
      .parse(req.body ?? {});

    const [existing] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Payment not found.");

    if (!["pending", "authorized", "review_required"].includes(existing.status)) {
      throw new EraHttpError(
        409,
        "invalid_state",
        `Payment in status "${existing.status}" cannot be cancelled.`
      );
    }

    const [updated] = await db
      .update(transactions)
      .set({
        status: "cancelled",
        failureReason: body.reason ?? "Cancelled via API",
        updatedAt: new Date(),
      })
      .where(and(eq(transactions.id, id), eq(transactions.merchantId, ctx.selectedMerchantId)))
      .returning();

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      correlationId: ctx.correlationId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      actorRole: ctx.selectedRole,
      actorIp: ctx.clientIp,
      userAgent: ctx.userAgent,
      sessionId: ctx.sessionId,
      action: "api.v1.payment_cancelled",
      resourceType: "transaction",
      resourceId: id,
      summary: `Cancelled payment ${id} via /v1/payments/${id}/cancel.`,
      beforeState: { status: existing.status },
      afterState: { status: "cancelled", reason: body.reason ?? "Cancelled via API" },
    }).catch(() => {});

    res.json({ payment: serializeTransaction(updated) });
  })
);

/* ------------------------------------------------------------------ */
/* Refunds                                                            */
/* ------------------------------------------------------------------ */

developerV1Router.post(
  "/refunds",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("refunds:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        transactionId: z.string().trim().min(1).max(120),
        amountMinor: z.number().int().positive().max(100_000_000_000),
        reason: z.string().trim().max(240).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(req.body);

    const idempotencyKey =
      getIdempotencyKey(req, body.idempotencyKey) ?? `v1ref_${crypto.randomUUID()}`;

    const outcome = await requestOrExecuteRefundAtomically({
      merchantId: ctx.selectedMerchantId,
      transactionId: body.transactionId,
      amountMinor: body.amountMinor,
      reason: body.reason,
      idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });

    res.status(outcome.statusCode).json(outcome.body);
  })
);

developerV1Router.get(
  "/refunds",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("refunds:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 25, 100);
    const offset = parseOffset(req.query.offset);
    const rows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(refunds.createdAt))
      .limit(limit + 1)
      .offset(offset);
    const hasMore = rows.length > limit;
    res.json({
      data: rows.slice(0, limit).map((r) => ({
        id: r.id,
        transactionId: r.transactionId,
        amountMinor: Number(r.amountMinor),
        currency: r.currency,
        status: r.status,
        reason: r.reason,
        providerReference: r.providerReference,
        approvalRequestId: r.approvalRequestId,
        createdAt: r.createdAt.toISOString(),
      })),
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
    });
  })
);

developerV1Router.get(
  "/refunds/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("refunds:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [row] = await db
      .select()
      .from(refunds)
      .where(
        and(eq(refunds.id, String(req.params.id)), eq(refunds.merchantId, ctx.selectedMerchantId))
      )
      .limit(1);
    if (!row) throw new EraHttpError(404, "not_found", "Refund not found.");
    res.json({
      refund: {
        id: row.id,
        transactionId: row.transactionId,
        amountMinor: Number(row.amountMinor),
        currency: row.currency,
        status: row.status,
        reason: row.reason,
        providerReference: row.providerReference,
        approvalRequestId: row.approvalRequestId,
        createdAt: row.createdAt.toISOString(),
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* Transfers & Payouts                                                */
/* ------------------------------------------------------------------ */

developerV1Router.post(
  "/transfers",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        sourceAccount: z.string().trim().min(1).max(120),
        destinationAccount: z.string().trim().min(1).max(120),
        amountMinor: z.number().int().positive().max(100_000_000_000),
        currency: z.enum(SUPPORTED_CURRENCIES),
        description: z.string().trim().max(240).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(req.body);

    const idempotencyKey =
      getIdempotencyKey(req, body.idempotencyKey) ?? `v1tr_${crypto.randomUUID()}`;

    const outcome = await requestOrExecuteTransferAtomically({
      merchantId: ctx.selectedMerchantId,
      sourceAccount: body.sourceAccount,
      destinationAccount: body.destinationAccount,
      amountMinor: body.amountMinor,
      currency: body.currency,
      description: body.description,
      idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });

    res.status(outcome.statusCode).json(outcome.body);
  })
);

developerV1Router.get(
  "/transfers",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 25, 100);
    const offset = parseOffset(req.query.offset);
    const rows = await db
      .select()
      .from(transfers)
      .where(eq(transfers.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(transfers.createdAt))
      .limit(limit + 1)
      .offset(offset);
    const hasMore = rows.length > limit;
    res.json({
      data: rows.slice(0, limit).map((t) => ({
        id: t.id,
        sourceAccount: t.sourceAccount,
        destinationAccount: t.destinationAccount,
        amountMinor: Number(t.amountMinor),
        currency: t.currency,
        status: t.status,
        provider: t.provider,
        providerReference: t.providerReference,
        description: t.description,
        approvalRequestId: t.approvalRequestId,
        failureReason: t.failureReason,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
    });
  })
);

developerV1Router.get(
  "/transfers/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [row] = await db
      .select()
      .from(transfers)
      .where(
        and(eq(transfers.id, String(req.params.id)), eq(transfers.merchantId, ctx.selectedMerchantId))
      )
      .limit(1);
    if (!row) throw new EraHttpError(404, "not_found", "Transfer not found.");
    res.json({
      transfer: {
        id: row.id,
        sourceAccount: row.sourceAccount,
        destinationAccount: row.destinationAccount,
        amountMinor: Number(row.amountMinor),
        currency: row.currency,
        status: row.status,
        provider: row.provider,
        providerReference: row.providerReference,
        description: row.description,
        approvalRequestId: row.approvalRequestId,
        failureReason: row.failureReason,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* Customers                                                          */
/* ------------------------------------------------------------------ */

developerV1Router.get(
  "/customers",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 25, 100);
    const offset = parseOffset(req.query.offset);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const whereClause = q
      ? and(
          eq(customers.merchantId, ctx.selectedMerchantId),
          or(ilike(customers.name, `%${q}%`), ilike(customers.email, `%${q}%`))
        )
      : eq(customers.merchantId, ctx.selectedMerchantId);

    const rows = await db
      .select()
      .from(customers)
      .where(whereClause)
      .orderBy(desc(customers.createdAt))
      .limit(limit + 1)
      .offset(offset);
    const hasMore = rows.length > limit;
    res.json({
      data: rows.slice(0, limit).map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        country: c.country,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
    });
  })
);

developerV1Router.post(
  "/customers",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        name: z.string().trim().min(1).max(160),
        email: z.string().trim().email().max(320),
        phone: z.string().trim().max(40).optional(),
        country: z.string().trim().min(2).max(2).optional(),
      })
      .parse(req.body);

    const [created] = await db
      .insert(customers)
      .values({
        id: `cus_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        merchantId: ctx.selectedMerchantId,
        name: body.name,
        email: body.email.toLowerCase(),
        phone: body.phone ?? null,
        country: (body.country ?? "GH").toUpperCase(),
      })
      .returning();

    res.status(201).json({
      customer: {
        id: created.id,
        name: created.name,
        email: created.email,
        phone: created.phone,
        country: created.country,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.get(
  "/customers/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [customer] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), eq(customers.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!customer) throw new EraHttpError(404, "not_found", "Customer not found.");

    const recentPayments = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.customerId, id), eq(transactions.merchantId, ctx.selectedMerchantId)))
      .orderBy(desc(transactions.createdAt))
      .limit(10);

    res.json({
      customer: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        country: customer.country,
        createdAt: customer.createdAt.toISOString(),
        updatedAt: customer.updatedAt.toISOString(),
      },
      recentPayments: recentPayments.map(serializeTransaction),
    });
  })
);

developerV1Router.patch(
  "/customers/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({
        name: z.string().trim().min(1).max(160).optional(),
        email: z.string().trim().email().max(320).optional(),
        phone: z.string().trim().max(40).nullable().optional(),
        country: z.string().trim().min(2).max(2).optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), eq(customers.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Customer not found.");

    const [updated] = await db
      .update(customers)
      .set({
        name: body.name ?? existing.name,
        email: body.email ? body.email.toLowerCase() : existing.email,
        phone: body.phone !== undefined ? body.phone : existing.phone,
        country: body.country ? body.country.toUpperCase() : existing.country,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, existing.id))
      .returning();

    res.json({
      customer: {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        country: updated.country,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.delete(
  "/customers/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const linkedInvoices = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.customerId, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (linkedInvoices.length > 0) {
      throw new EraHttpError(
        409,
        "customer_has_invoices",
        "Customers referenced by invoices cannot be deleted."
      );
    }
    await db
      .delete(customers)
      .where(and(eq(customers.id, id), eq(customers.merchantId, ctx.selectedMerchantId)));
    res.status(204).end();
  })
);

/* ------------------------------------------------------------------ */
/* Payment Links & Hosted Checkout Sessions                           */
/* ------------------------------------------------------------------ */

developerV1Router.get(
  "/payment-links",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const rows = await db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(paymentLinks.createdAt))
      .limit(100);
    res.json({
      data: rows.map((link) => ({
        id: link.id,
        slug: link.slug,
        url: `${baseUrl}/pay/${link.slug}`,
        title: link.title,
        description: link.description,
        amountMinor: link.amountMinor === null ? null : Number(link.amountMinor),
        currency: link.currency,
        enabledMethods: safeJsonParse<string[]>(link.enabledMethodsJson, ["card"]),
        reusable: link.reusable,
        active: link.active,
        paymentCount: link.paymentCount,
        expiresAt: link.expiresAt?.toISOString() ?? null,
        createdAt: link.createdAt.toISOString(),
        updatedAt: link.updatedAt.toISOString(),
      })),
    });
  })
);

developerV1Router.post(
  "/payment-links",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const body = z
      .object({
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(500).optional(),
        amountMinor: z.number().int().positive().max(100_000_000_000).nullable().optional(),
        currency: z.enum(SUPPORTED_CURRENCIES),
        enabledMethods: z.array(z.enum(SUPPORTED_METHODS)).min(1).optional(),
        reusable: z.boolean().optional(),
        expiresAt: z.string().datetime().optional(),
      })
      .parse(req.body);

    const id = `plink_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const slug = `pay-${crypto.randomBytes(5).toString("hex")}`;
    const enabledMethods = body.enabledMethods ?? ["card", "mobile_money", "bank_transfer"];

    const [created] = await db
      .insert(paymentLinks)
      .values({
        id,
        merchantId: ctx.selectedMerchantId,
        slug,
        title: body.title,
        description: body.description ?? null,
        amountMinor: body.amountMinor ?? null,
        currency: body.currency,
        enabledMethodsJson: JSON.stringify(enabledMethods),
        reusable: body.reusable ?? true,
        active: true,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      })
      .returning();

    res.status(201).json({
      paymentLink: {
        id: created.id,
        slug: created.slug,
        url: `${baseUrl}/pay/${created.slug}`,
        title: created.title,
        description: created.description,
        amountMinor: created.amountMinor === null ? null : Number(created.amountMinor),
        currency: created.currency,
        enabledMethods,
        reusable: created.reusable,
        active: created.active,
        paymentCount: created.paymentCount,
        expiresAt: created.expiresAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.get(
  "/payment-links/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const identifier = String(req.params.id);
    const [link] = await db
      .select()
      .from(paymentLinks)
      .where(
        and(
          eq(paymentLinks.merchantId, ctx.selectedMerchantId),
          or(eq(paymentLinks.id, identifier), eq(paymentLinks.slug, identifier))
        )
      )
      .limit(1);
    if (!link) throw new EraHttpError(404, "not_found", "Payment link not found.");
    res.json({
      paymentLink: {
        id: link.id,
        slug: link.slug,
        url: `${baseUrl}/pay/${link.slug}`,
        title: link.title,
        description: link.description,
        amountMinor: link.amountMinor === null ? null : Number(link.amountMinor),
        currency: link.currency,
        enabledMethods: safeJsonParse<string[]>(link.enabledMethodsJson, ["card"]),
        reusable: link.reusable,
        active: link.active,
        paymentCount: link.paymentCount,
        expiresAt: link.expiresAt?.toISOString() ?? null,
        createdAt: link.createdAt.toISOString(),
        updatedAt: link.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.patch(
  "/payment-links/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const id = String(req.params.id);
    const body = z
      .object({
        title: z.string().trim().min(1).max(160).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        active: z.boolean().optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(paymentLinks)
      .where(and(eq(paymentLinks.id, id), eq(paymentLinks.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Payment link not found.");

    const [updated] = await db
      .update(paymentLinks)
      .set({
        title: body.title ?? existing.title,
        description: body.description !== undefined ? body.description : existing.description,
        active: body.active ?? existing.active,
        updatedAt: new Date(),
      })
      .where(eq(paymentLinks.id, existing.id))
      .returning();

    res.json({
      paymentLink: {
        id: updated.id,
        slug: updated.slug,
        url: `${baseUrl}/pay/${updated.slug}`,
        title: updated.title,
        description: updated.description,
        amountMinor: updated.amountMinor === null ? null : Number(updated.amountMinor),
        currency: updated.currency,
        enabledMethods: safeJsonParse<string[]>(updated.enabledMethodsJson, ["card"]),
        reusable: updated.reusable,
        active: updated.active,
        paymentCount: updated.paymentCount,
        expiresAt: updated.expiresAt?.toISOString() ?? null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.post(
  "/checkout/sessions",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const body = z
      .object({
        amountMinor: z.number().int().positive().max(100_000_000_000),
        currency: z.enum(SUPPORTED_CURRENCIES),
        description: z.string().trim().min(1).max(240),
        customerEmail: z.string().trim().email().max(320).optional(),
        customerId: z.string().trim().max(120).optional(),
        enabledMethods: z.array(z.enum(SUPPORTED_METHODS)).min(1).optional(),
        expiresInMinutes: z.number().int().min(5).max(1440).optional(),
      })
      .parse(req.body);

    const id = `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const enabledMethods = body.enabledMethods ?? ["card", "mobile_money", "bank_transfer", "qr"];
    const expiresAt = new Date(Date.now() + (body.expiresInMinutes ?? 30) * 60_000);

    const [created] = await db
      .insert(checkoutSessions)
      .values({
        id,
        merchantId: ctx.selectedMerchantId,
        customerId: body.customerId ?? null,
        amountMinor: body.amountMinor,
        currency: body.currency,
        description: body.description,
        enabledMethodsJson: JSON.stringify(enabledMethods),
        status: "open",
        customerEmail: body.customerEmail ?? null,
        expiresAt,
      })
      .returning();

    res.status(201).json({
      session: {
        id: created.id,
        url: `${baseUrl}/checkout/${created.id}`,
        status: created.status,
        amountMinor: Number(created.amountMinor),
        currency: created.currency,
        description: created.description,
        enabledMethods,
        customerEmail: created.customerEmail,
        transactionId: created.transactionId,
        expiresAt: created.expiresAt.toISOString(),
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

developerV1Router.get(
  "/checkout/sessions/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const baseUrl = getBaseUrl(req);
    const id = String(req.params.id);
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(and(eq(checkoutSessions.id, id), eq(checkoutSessions.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!session) throw new EraHttpError(404, "not_found", "Checkout session not found.");
    res.json({
      session: {
        id: session.id,
        url: `${baseUrl}/checkout/${session.id}`,
        status: session.status,
        amountMinor: Number(session.amountMinor),
        currency: session.currency,
        description: session.description,
        enabledMethods: safeJsonParse<string[]>(session.enabledMethodsJson, ["card"]),
        customerEmail: session.customerEmail,
        transactionId: session.transactionId,
        expiresAt: session.expiresAt.toISOString(),
        completedAt: session.completedAt?.toISOString() ?? null,
        createdAt: session.createdAt.toISOString(),
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* Invoices                                                           */
/* ------------------------------------------------------------------ */

function invoiceTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildCheckoutUrl(req: DeveloperAuthRequest, sessionId: string | null): string | null {
  if (!sessionId) return null;
  const origin =
    process.env["APP_URL"]?.trim() ||
    process.env["ERA_PORTAL_ORIGIN"]?.trim() ||
    `${req.protocol}://${req.get("host")}`;
  return `${origin.replace(/\/$/, "")}/checkout/${sessionId}`;
}

developerV1Router.get(
  "/invoices/summary",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select({
        currency: invoices.currency,
        dueDate: invoices.dueDate,
        status: invoices.status,
        totalMinor: invoices.totalMinor,
      })
      .from(invoices)
      .where(eq(invoices.merchantId, ctx.selectedMerchantId));

    const todayStr = invoiceTodayIso();
    let draftCount = 0;
    let openCount = 0;
    let overdueCount = 0;
    let paidCount = 0;
    let voidCount = 0;

    const currencyMap = new Map<
      string,
      {
        currency: string;
        draftMinor: bigint;
        openMinor: bigint;
        overdueMinor: bigint;
        paidMinor: bigint;
        voidMinor: bigint;
      }
    >();

    for (const row of rows) {
      const amt = BigInt(row.totalMinor ?? 0);
      let bucket = currencyMap.get(row.currency);
      if (!bucket) {
        bucket = {
          currency: row.currency,
          draftMinor: 0n,
          openMinor: 0n,
          overdueMinor: 0n,
          paidMinor: 0n,
          voidMinor: 0n,
        };
        currencyMap.set(row.currency, bucket);
      }

      if (row.status === "draft") {
        draftCount += 1;
        bucket.draftMinor += amt;
      } else if (row.status === "open") {
        openCount += 1;
        bucket.openMinor += amt;
        if (row.dueDate < todayStr) {
          overdueCount += 1;
          bucket.overdueMinor += amt;
        }
      } else if (row.status === "paid") {
        paidCount += 1;
        bucket.paidMinor += amt;
      } else if (row.status === "void") {
        voidCount += 1;
        bucket.voidMinor += amt;
      }
    }

    const collectible = openCount + paidCount;
    const collectionRatePct =
      collectible > 0 ? Math.round((paidCount / collectible) * 1000) / 10 : 0;

    res.json({
      summary: {
        totalCount: rows.length,
        draftCount,
        openCount,
        overdueCount,
        paidCount,
        voidCount,
        collectionRatePct,
        byCurrency: Array.from(currencyMap.values()).map((c) => ({
          currency: c.currency,
          draftMinor: c.draftMinor.toString(),
          openMinor: c.openMinor.toString(),
          overdueMinor: c.overdueMinor.toString(),
          paidMinor: c.paidMinor.toString(),
          voidMinor: c.voidMinor.toString(),
        })),
      },
    });
  })
);

developerV1Router.get(
  "/invoices",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const statusFilter = typeof req.query["status"] === "string" ? req.query["status"].trim().toLowerCase() : "";
    const limit = parseLimit(req.query["limit"], 50, 200);
    const todayStr = invoiceTodayIso();

    const whereClause =
      statusFilter === "draft" || statusFilter === "open" || statusFilter === "paid" || statusFilter === "void"
        ? and(eq(invoices.merchantId, ctx.selectedMerchantId), eq(invoices.status, statusFilter))
        : statusFilter === "overdue"
          ? and(eq(invoices.merchantId, ctx.selectedMerchantId), eq(invoices.status, "open"))
          : eq(invoices.merchantId, ctx.selectedMerchantId);

    const rows = await db
      .select()
      .from(invoices)
      .where(whereClause)
      .orderBy(desc(invoices.createdAt))
      .limit(statusFilter === "overdue" ? 200 : limit);

    const filtered =
      statusFilter === "overdue"
        ? rows.filter((inv) => inv.dueDate < todayStr).slice(0, limit)
        : rows;

    res.json({
      data: filtered.map((inv) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerId: inv.customerId,
        currency: inv.currency,
        dueDate: inv.dueDate,
        subtotalMinor: Number(inv.subtotalMinor),
        taxRateBps: inv.taxRateBps,
        taxMinor: Number(inv.taxMinor),
        totalMinor: Number(inv.totalMinor),
        status: inv.status,
        isOverdue: inv.status === "open" && inv.dueDate < todayStr,
        checkoutSessionId: inv.checkoutSessionId,
        checkoutUrl: buildCheckoutUrl(req, inv.checkoutSessionId),
        notes: inv.notes,
        paidAt: inv.paidAt?.toISOString() ?? null,
        createdAt: inv.createdAt.toISOString(),
        updatedAt: inv.updatedAt.toISOString(),
      })),
    });
  })
);

const V1InvoiceItemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: z.number().int().positive().max(10_000),
  unitPriceMinor: z.number().int().nonnegative().max(10_000_000_000),
});

developerV1Router.post(
  "/invoices",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        customerId: z.string().trim().min(1).max(120),
        currency: z.enum(SUPPORTED_CURRENCIES),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        taxRateBps: z.number().int().min(0).max(5000).optional(),
        notes: z.string().trim().max(500).optional(),
        issueImmediately: z.boolean().optional(),
        enabledMethods: z.array(z.enum(SUPPORTED_METHODS)).min(1).optional(),
        items: z.array(V1InvoiceItemSchema).min(1).max(50),
      })
      .parse(req.body);

    const [customer] = await db
      .select({ id: customers.id, email: customers.email })
      .from(customers)
      .where(and(eq(customers.id, body.customerId), eq(customers.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!customer) throw new EraHttpError(404, "not_found", "Customer not found in this workspace.");

    const subtotalMinor = body.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceMinor,
      0
    );
    const taxRateBps = body.taxRateBps ?? 0;
    const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10_000);
    const totalMinor = subtotalMinor + taxMinor;

    const invoiceId = `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const invoiceNumber = `INV-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const issueNow = Boolean(body.issueImmediately);
    const sessionId = issueNow ? `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}` : null;
    const enabledMethods = body.enabledMethods ?? ["card", "mobile_money", "bank_transfer", "digital_wallet", "smartpay_wallet"];

    const created = await db.transaction(async (tx) => {
      const [inv] = await tx
        .insert(invoices)
        .values({
          id: invoiceId,
          merchantId: ctx.selectedMerchantId,
          customerId: customer.id,
          invoiceNumber,
          currency: body.currency,
          dueDate: body.dueDate,
          subtotalMinor,
          taxRateBps,
          taxMinor,
          totalMinor,
          status: issueNow ? "open" : "draft",
          checkoutSessionId: sessionId,
          notes: body.notes ?? null,
        })
        .returning();

      const itemRows = body.items.map((item) => ({
        id: `invi_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        invoiceId,
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineTotalMinor: item.quantity * item.unitPriceMinor,
      }));
      await tx.insert(invoiceItems).values(itemRows);

      if (sessionId) {
        await tx.insert(checkoutSessions).values({
          id: sessionId,
          merchantId: ctx.selectedMerchantId,
          invoiceId,
          customerId: customer.id,
          amountMinor: totalMinor,
          currency: body.currency,
          description: `Invoice ${invoiceNumber}`,
          enabledMethodsJson: JSON.stringify(enabledMethods),
          customerEmail: customer.email,
          status: "open",
          expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });
      }

      return { inv, itemRows };
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: issueNow ? "v1.invoice.created_and_issued" : "v1.invoice.created",
      resourceType: "invoice",
      resourceId: created.inv.id,
      summary: `${issueNow ? "Created & issued" : "Created draft"} invoice ${invoiceNumber} via /v1`,
      afterState: { status: created.inv.status, currency: body.currency, totalMinor },
    }).catch(() => {});

    res.status(201).json({
      invoice: {
        id: created.inv.id,
        invoiceNumber: created.inv.invoiceNumber,
        customerId: created.inv.customerId,
        currency: created.inv.currency,
        dueDate: created.inv.dueDate,
        subtotalMinor: Number(created.inv.subtotalMinor),
        taxRateBps: created.inv.taxRateBps,
        taxMinor: Number(created.inv.taxMinor),
        totalMinor: Number(created.inv.totalMinor),
        status: created.inv.status,
        isOverdue: created.inv.status === "open" && created.inv.dueDate < invoiceTodayIso(),
        checkoutSessionId: created.inv.checkoutSessionId,
        checkoutUrl: buildCheckoutUrl(req, created.inv.checkoutSessionId),
        notes: created.inv.notes,
        items: created.itemRows,
        createdAt: created.inv.createdAt.toISOString(),
      },
    });
  })
);

developerV1Router.get(
  "/invoices/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [row] = await db
      .select({
        inv: invoices,
        customerName: customers.name,
        customerEmail: customers.email,
      })
      .from(invoices)
      .innerJoin(customers, eq(invoices.customerId, customers.id))
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!row) throw new EraHttpError(404, "not_found", "Invoice not found.");
    const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, row.inv.id));
    res.json({
      invoice: {
        id: row.inv.id,
        invoiceNumber: row.inv.invoiceNumber,
        customerId: row.inv.customerId,
        customer: {
          id: row.inv.customerId,
          name: row.customerName,
          email: row.customerEmail,
        },
        currency: row.inv.currency,
        dueDate: row.inv.dueDate,
        subtotalMinor: Number(row.inv.subtotalMinor),
        taxRateBps: row.inv.taxRateBps,
        taxMinor: Number(row.inv.taxMinor),
        totalMinor: Number(row.inv.totalMinor),
        status: row.inv.status,
        isOverdue: row.inv.status === "open" && row.inv.dueDate < invoiceTodayIso(),
        checkoutSessionId: row.inv.checkoutSessionId,
        checkoutUrl: buildCheckoutUrl(req, row.inv.checkoutSessionId),
        notes: row.inv.notes,
        paidAt: row.inv.paidAt?.toISOString() ?? null,
        items: items.map((i) => ({
          id: i.id,
          description: i.description,
          quantity: i.quantity,
          unitPriceMinor: Number(i.unitPriceMinor),
          lineTotalMinor: Number(i.lineTotalMinor),
        })),
        createdAt: row.inv.createdAt.toISOString(),
        updatedAt: row.inv.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.patch(
  "/invoices/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({
        customerId: z.string().trim().min(1).max(120).optional(),
        currency: z.enum(SUPPORTED_CURRENCIES).optional(),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        taxRateBps: z.number().int().min(0).max(5000).optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        items: z.array(V1InvoiceItemSchema).min(1).max(50).optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status !== "draft") {
      throw new EraHttpError(409, "invalid_state", "Only draft invoices can be edited.");
    }

    if (body.customerId && body.customerId !== existing.customerId) {
      const [cust] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, body.customerId), eq(customers.merchantId, ctx.selectedMerchantId)))
        .limit(1);
      if (!cust) throw new EraHttpError(404, "not_found", "Customer not found in this workspace.");
    }

    const existingItems = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, existing.id));
    const effectiveItems =
      body.items ??
      existingItems.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPriceMinor: Number(i.unitPriceMinor),
      }));

    const subtotalMinor = effectiveItems.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceMinor,
      0
    );
    const taxRateBps = body.taxRateBps ?? existing.taxRateBps;
    const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10_000);
    const totalMinor = subtotalMinor + taxMinor;

    const updated = await db.transaction(async (tx) => {
      if (body.items) {
        await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, existing.id));
        await tx.insert(invoiceItems).values(
          body.items.map((item) => ({
            id: `invi_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
            invoiceId: existing.id,
            description: item.description,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            lineTotalMinor: item.quantity * item.unitPriceMinor,
          }))
        );
      }

      const [inv] = await tx
        .update(invoices)
        .set({
          customerId: body.customerId ?? existing.customerId,
          currency: body.currency ?? existing.currency,
          dueDate: body.dueDate ?? existing.dueDate,
          taxRateBps,
          subtotalMinor,
          taxMinor,
          totalMinor,
          notes: body.notes !== undefined ? body.notes : existing.notes,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, existing.id))
        .returning();
      return inv;
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.updated",
      resourceType: "invoice",
      resourceId: updated.id,
      summary: `Updated draft invoice ${updated.invoiceNumber} via /v1`,
      afterState: { currency: updated.currency, taxRateBps: updated.taxRateBps, totalMinor },
    }).catch(() => {});

    res.json({
      invoice: {
        id: updated.id,
        invoiceNumber: updated.invoiceNumber,
        status: updated.status,
        currency: updated.currency,
        dueDate: updated.dueDate,
        subtotalMinor: Number(updated.subtotalMinor),
        taxRateBps: updated.taxRateBps,
        taxMinor: Number(updated.taxMinor),
        totalMinor: Number(updated.totalMinor),
        notes: updated.notes,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.post(
  "/invoices/:id/finalize",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status !== "draft") {
      throw new EraHttpError(
        409,
        "invalid_state",
        `Only draft invoices can be finalized (current status: ${existing.status}).`
      );
    }

    const [customer] = await db
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.id, existing.customerId))
      .limit(1);

    const sessionId = existing.checkoutSessionId ?? `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const updated = await db.transaction(async (tx) => {
      if (!existing.checkoutSessionId) {
        await tx.insert(checkoutSessions).values({
          id: sessionId,
          merchantId: ctx.selectedMerchantId,
          invoiceId: existing.id,
          customerId: existing.customerId,
          amountMinor: existing.totalMinor,
          currency: existing.currency,
          description: `Invoice ${existing.invoiceNumber}`,
          enabledMethodsJson: JSON.stringify([
            "card",
            "mobile_money",
            "bank_transfer",
            "digital_wallet",
            "ussd",
            "qr",
            "tap",
            "smartpay_wallet",
          ]),
          customerEmail: customer?.email ?? null,
          status: "open",
          expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });
      }
      const [inv] = await tx
        .update(invoices)
        .set({ status: "open", checkoutSessionId: sessionId, updatedAt: new Date() })
        .where(eq(invoices.id, existing.id))
        .returning();
      return inv;
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.finalized",
      resourceType: "invoice",
      resourceId: updated.id,
      summary: `Finalized invoice ${updated.invoiceNumber} via /v1`,
      afterState: { status: "open", checkoutSessionId: sessionId },
    }).catch(() => {});

    res.json({
      invoice: {
        id: updated.id,
        invoiceNumber: updated.invoiceNumber,
        status: updated.status,
        totalMinor: Number(updated.totalMinor),
        currency: updated.currency,
        dueDate: updated.dueDate,
        checkoutSessionId: sessionId,
        checkoutUrl: buildCheckoutUrl(req, sessionId),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.post(
  "/invoices/:id/duplicate",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [source] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!source) throw new EraHttpError(404, "not_found", "Invoice not found.");

    const sourceItems = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, source.id));
    const newId = `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const newNumber = `INV-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const [created] = await db.transaction(async (tx) => {
      const [inv] = await tx
        .insert(invoices)
        .values({
          id: newId,
          merchantId: ctx.selectedMerchantId,
          customerId: source.customerId,
          invoiceNumber: newNumber,
          currency: source.currency,
          dueDate: source.dueDate,
          subtotalMinor: source.subtotalMinor,
          taxRateBps: source.taxRateBps,
          taxMinor: source.taxMinor,
          totalMinor: source.totalMinor,
          status: "draft",
          checkoutSessionId: null,
          notes: source.notes,
        })
        .returning();

      if (sourceItems.length > 0) {
        await tx.insert(invoiceItems).values(
          sourceItems.map((i) => ({
            id: `invi_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
            invoiceId: newId,
            description: i.description,
            quantity: i.quantity,
            unitPriceMinor: i.unitPriceMinor,
            lineTotalMinor: i.lineTotalMinor,
          }))
        );
      }
      return [inv];
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.duplicated",
      resourceType: "invoice",
      resourceId: created.id,
      summary: `Duplicated invoice ${source.invoiceNumber} to ${newNumber} via /v1`,
    }).catch(() => {});

    res.status(201).json({
      invoice: {
        id: created.id,
        invoiceNumber: created.invoiceNumber,
        status: created.status,
        currency: created.currency,
        dueDate: created.dueDate,
        totalMinor: Number(created.totalMinor),
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

developerV1Router.post(
  "/invoices/:id/mark-paid",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({
        reference: z.string().trim().max(120).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body ?? {});

    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status === "paid") throw new EraHttpError(409, "invalid_state", "Invoice is already paid.");
    if (existing.status === "void") throw new EraHttpError(409, "invalid_state", "Voided invoices cannot be marked paid.");

    const paidAt = new Date();
    const extraParts = [
      body.reference ? `Ref: ${body.reference}` : null,
      body.note ? body.note : null,
    ].filter(Boolean);
    const manualTag = extraParts.length > 0 ? `[Marked paid manually — ${extraParts.join(" · ")}]` : "[Marked paid manually]";
    const updatedNotes = [existing.notes?.trim(), manualTag].filter(Boolean).join("\n").slice(0, 500);

    await db.transaction(async (tx) => {
      await tx
        .update(invoices)
        .set({ status: "paid", paidAt, notes: updatedNotes, updatedAt: paidAt })
        .where(eq(invoices.id, existing.id));

      if (existing.checkoutSessionId) {
        await tx
          .update(checkoutSessions)
          .set({ status: "completed", completedAt: paidAt })
          .where(
            and(
              eq(checkoutSessions.id, existing.checkoutSessionId),
              eq(checkoutSessions.merchantId, ctx.selectedMerchantId),
              eq(checkoutSessions.status, "open")
            )
          );
      }
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.marked_paid",
      resourceType: "invoice",
      resourceId: existing.id,
      summary: `Marked invoice ${existing.invoiceNumber} paid via /v1`,
      afterState: { status: "paid", reference: body.reference ?? null },
    }).catch(() => {});

    res.json({
      invoice: {
        id: existing.id,
        invoiceNumber: existing.invoiceNumber,
        status: "paid",
        paidAt: paidAt.toISOString(),
      },
    });
  })
);

developerV1Router.post(
  "/invoices/:id/void",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status === "paid") {
      throw new EraHttpError(409, "invalid_state", "Paid invoices cannot be voided.");
    }

    await db.transaction(async (tx) => {
      await tx
        .update(invoices)
        .set({ status: "void", updatedAt: new Date() })
        .where(eq(invoices.id, existing.id));

      if (existing.checkoutSessionId) {
        await tx
          .update(checkoutSessions)
          .set({ status: "expired" })
          .where(
            and(
              eq(checkoutSessions.id, existing.checkoutSessionId),
              eq(checkoutSessions.merchantId, ctx.selectedMerchantId),
              eq(checkoutSessions.status, "open")
            )
          );
      }
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.voided",
      resourceType: "invoice",
      resourceId: existing.id,
      summary: `Voided invoice ${existing.invoiceNumber} via /v1`,
      afterState: { status: "void" },
    }).catch(() => {});

    res.json({ invoice: { id: existing.id, invoiceNumber: existing.invoiceNumber, status: "void" } });
  })
);

developerV1Router.delete(
  "/invoices/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status !== "draft") {
      throw new EraHttpError(409, "invalid_state", "Only draft invoices can be deleted.");
    }

    await db.delete(invoices).where(eq(invoices.id, existing.id));

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "v1.invoice.deleted",
      resourceType: "invoice",
      resourceId: existing.id,
      summary: `Deleted draft invoice ${existing.invoiceNumber} via /v1`,
    }).catch(() => {});

    res.status(204).end();
  })
);

/* ------------------------------------------------------------------ */
/* Webhooks                                                           */
/* ------------------------------------------------------------------ */

developerV1Router.get(
  "/webhooks",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(webhookEndpoints.createdAt));
    res.json({
      data: rows.map((w) => ({
        id: w.id,
        url: w.url,
        events: safeJsonParse<string[]>(w.eventsJson, []),
        active: w.active,
        createdAt: w.createdAt.toISOString(),
        updatedAt: w.updatedAt.toISOString(),
      })),
    });
  })
);

developerV1Router.post(
  "/webhooks",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        url: z.string().trim().url().max(500),
        secret: z.string().min(12).max(200),
        events: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
      })
      .parse(req.body);

    if (!isSafePublicHttpsUrl(body.url)) {
      throw new EraHttpError(
        400,
        "unsafe_webhook_url",
        "Webhook URL must be a public HTTPS endpoint on port 443."
      );
    }

    const [created] = await db
      .insert(webhookEndpoints)
      .values({
        id: `wh_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        merchantId: ctx.selectedMerchantId,
        url: body.url,
        secretHash: crypto.createHash("sha256").update(body.secret).digest("hex"),
        eventsJson: JSON.stringify(body.events),
        active: true,
      })
      .returning();

    res.status(201).json({
      endpoint: {
        id: created.id,
        url: created.url,
        events: body.events,
        active: created.active,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.get(
  "/webhooks/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const [endpoint] = await db
      .select()
      .from(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!endpoint) throw new EraHttpError(404, "not_found", "Webhook endpoint not found.");

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.endpointId, endpoint.id),
          eq(webhookDeliveries.merchantId, ctx.selectedMerchantId)
        )
      );

    res.json({
      endpoint: {
        id: endpoint.id,
        url: endpoint.url,
        events: safeJsonParse<string[]>(endpoint.eventsJson, []),
        active: endpoint.active,
        deliveryCount: Number(count ?? 0),
        createdAt: endpoint.createdAt.toISOString(),
        updatedAt: endpoint.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.patch(
  "/webhooks/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({
        url: z.string().trim().url().max(500).optional(),
        events: z.array(z.string().trim().min(1).max(80)).min(1).max(50).optional(),
        active: z.boolean().optional(),
      })
      .parse(req.body);

    if (body.url && !isSafePublicHttpsUrl(body.url)) {
      throw new EraHttpError(
        400,
        "unsafe_webhook_url",
        "Webhook URL must be a public HTTPS endpoint on port 443."
      );
    }

    const [existing] = await db
      .select()
      .from(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Webhook endpoint not found.");

    const [updated] = await db
      .update(webhookEndpoints)
      .set({
        url: body.url ?? existing.url,
        eventsJson: body.events ? JSON.stringify(body.events) : existing.eventsJson,
        active: body.active ?? existing.active,
        updatedAt: new Date(),
      })
      .where(eq(webhookEndpoints.id, existing.id))
      .returning();

    res.json({
      endpoint: {
        id: updated.id,
        url: updated.url,
        events: safeJsonParse<string[]>(updated.eventsJson, []),
        active: updated.active,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

developerV1Router.delete(
  "/webhooks/:id",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    await db
      .delete(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.id, String(req.params.id)),
          eq(webhookEndpoints.merchantId, ctx.selectedMerchantId)
        )
      );
    res.status(204).end();
  })
);

developerV1Router.get(
  "/webhooks/:id/deliveries",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.endpointId, String(req.params.id)),
          eq(webhookDeliveries.merchantId, ctx.selectedMerchantId)
        )
      )
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(50);

    res.json({
      data: rows.map((d) => ({
        id: d.id,
        endpointId: d.endpointId,
        eventType: d.eventType,
        payload: safeJsonParse<unknown>(d.payloadJson, {}),
        status: d.status,
        attempts: d.attempts,
        lastStatusCode: d.lastStatusCode,
        lastError: d.lastError,
        createdAt: d.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.post(
  "/webhooks/:id/test",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const id = String(req.params.id);
    const body = z
      .object({
        eventType: z.string().trim().min(1).max(80).optional(),
      })
      .parse(req.body ?? {});

    const [endpoint] = await db
      .select()
      .from(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!endpoint) throw new EraHttpError(404, "not_found", "Webhook endpoint not found.");

    const eventType = body.eventType ?? "ping.test";
    const eventPayload = {
      id: `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      type: eventType,
      apiVersion: "1.0.0",
      createdAt: new Date().toISOString(),
      merchantId: ctx.selectedMerchantId,
      data: {
        message: "Synthetic test event queued via SmartPay Developer API v1.",
        endpointId: endpoint.id,
      },
    };
    const serialized = JSON.stringify(eventPayload);
    const deliveryId = `whd_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    await db.insert(webhookDeliveries).values({
      id: deliveryId,
      endpointId: endpoint.id,
      merchantId: ctx.selectedMerchantId,
      eventType,
      payloadJson: serialized,
      status: "pending",
      attempts: 0,
      lastStatusCode: null,
      lastError: null,
    });

    const timestamp = Math.floor(Date.now() / 1000);
    const exampleSignatureHeader = signWebhookPayload(
      serialized,
      "whsec_your_signing_secret",
      timestamp
    );

    res.status(202).json({
      deliveryId,
      status: "queued",
      endpointUrl: endpoint.url,
      eventType,
      payload: eventPayload,
      signatureFormat: {
        headerName: "X-SmartPay-Signature",
        scheme: "HMAC-SHA256 over `${timestamp}.${rawBody}`",
        exampleHeader: exampleSignatureHeader,
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* Observability: Ledger, Settlements, Disputes, Risk & Events        */
/* ------------------------------------------------------------------ */

developerV1Router.get(
  "/ledger/entries",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 50, 200);
    const currency = typeof req.query.currency === "string" ? req.query.currency.trim().toUpperCase() : "";
    const conditions = [eq(ledgerEntries.merchantId, ctx.selectedMerchantId)];
    if (currency) conditions.push(eq(ledgerEntries.currency, currency));

    const rows = await db
      .select()
      .from(ledgerEntries)
      .where(and(...conditions))
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(limit);

    res.json({
      data: rows.map((e) => ({
        id: e.id,
        transactionId: e.transactionId,
        account: e.account,
        debitMinor: Number(e.debitMinor),
        creditMinor: Number(e.creditMinor),
        currency: e.currency,
        reference: e.reference,
        postingReference: e.postingReference,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.get(
  "/settlements",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("settlements:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(settlementBatches)
      .where(eq(settlementBatches.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(settlementBatches.createdAt))
      .limit(100);
    res.json({
      data: rows.map((s) => ({
        id: s.id,
        currency: s.currency,
        totalAmountMinor: Number(s.totalAmountMinor),
        transactionCount: s.transactionCount,
        status: s.status,
        settlementType: s.settlementType,
        scheduleAt: s.scheduleAt.toISOString(),
        paidAt: s.paidAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.get(
  "/disputes",
  requireApiKeyOrFirebaseAuth,
  requireApiScope(["payments:read", "chargebacks:write"]),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(chargebacks)
      .where(eq(chargebacks.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(chargebacks.createdAt))
      .limit(100);
    res.json({
      data: rows.map((d) => ({
        id: d.id,
        transactionId: d.transactionId,
        amountMinor: Number(d.amountMinor),
        currency: d.currency,
        reason: d.reason,
        status: d.status,
        providerReference: d.providerReference,
        evidenceSubmittedAt: d.evidenceSubmittedAt?.toISOString() ?? null,
        resolvedAt: d.resolvedAt?.toISOString() ?? null,
        createdAt: d.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.get(
  "/risk/evaluations",
  requireApiKeyOrFirebaseAuth,
  requireApiScope("risk:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(fraudEvaluations)
      .where(eq(fraudEvaluations.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(fraudEvaluations.createdAt))
      .limit(100);
    res.json({
      data: rows.map((ev) => ({
        id: ev.id,
        transactionId: ev.transactionId,
        score: ev.score,
        decision: ev.decision,
        triggeredRules: safeJsonParse<unknown[]>(ev.triggeredRulesJson, []),
        resolvedAt: ev.resolvedAt?.toISOString() ?? null,
        createdAt: ev.createdAt.toISOString(),
      })),
    });
  })
);

developerV1Router.get(
  "/events",
  requireApiKeyOrFirebaseAuth,
  requireApiScope(["trace:read", "api_keys:read"]),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = parseLimit(req.query.limit, 50, 200);
    const rows = await db
      .select()
      .from(apiAuditEvents)
      .where(eq(apiAuditEvents.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(apiAuditEvents.createdAt))
      .limit(limit);
    res.json({
      data: rows.map((ev) => ({
        id: ev.id,
        seq: ev.seq,
        correlationId: ev.correlationId,
        action: ev.action,
        resourceType: ev.resourceType,
        resourceId: ev.resourceId,
        summary: ev.summary,
        actorRole: ev.actorRole,
        eventHash: ev.eventHash,
        createdAt: ev.createdAt.toISOString(),
      })),
    });
  })
);

// Consistent error handler scoped to /v1 routes
developerV1Router.use((err: unknown, req: DeveloperAuthRequest, res: Response, _next: NextFunction) => {
  const correlationId = req.correlationId ?? req.eraAuth?.correlationId;
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: "Request validation failed.",
      details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      correlationId,
    });
    return;
  }
  if (err instanceof EraHttpError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      correlationId,
    });
    return;
  }
  if (isDatabaseUnavailableError(err) || !isDatabaseConfigured) {
    res.status(503).json({
      error: "database_unavailable",
      message: "Database is temporarily unavailable.",
      correlationId,
    });
    return;
  }
  console.error("Developer v1 API error:", err);
  res.status(500).json({
    error: "internal_error",
    message: "An unexpected error occurred while processing the API request.",
    correlationId,
  });
});
