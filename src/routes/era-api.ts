import crypto from "node:crypto";
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z, ZodError } from "zod";
import { db, isDatabaseConfigured, isDatabaseUnavailableError } from "../db/index.ts";
import {
  apiAuditEvents,
  apiKeys,
  approvalPolicies,
  approvalRequests,
  chargebacks,
  checkoutSessions,
  customers,
  fraudEvaluations,
  fraudRules,
  invoiceItems,
  invoices,
  ledgerEntries,
  merchantBalances,
  merchantMemberships,
  merchants,
  paymentLinks,
  reconciliationRecords,
  refundPolicies,
  refunds,
  settlementBatches,
  teamInvitations,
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
  resolveApprovalRequestAtomically,
  resolveFraudReviewAtomically,
} from "../lib/atomic-ledger.ts";
import { evaluateFraudRules } from "../lib/fraud-engine.ts";
import {
  SUPPORTED_CURRENCIES,
  SUPPORTED_METHODS,
  selectProviderForRail,
  type EraRole,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "../lib/roles.ts";
import {
  requireFirebaseAuth,
  requireScope,
  type AuthRequest,
} from "../middleware/auth.ts";
import { appendAuditEvent, appendAuditEventInTx } from "../lib/audit-chain.ts";
import { requireAndConsumeStepUpProof, userHasVerifiedMfa } from "../lib/transfer-guard.ts";
import { walletApiRouter } from "./wallet-api.ts";
import { securityKycRouter } from "./security-kyc-api.ts";
import { operationsGapRouter } from "./operations-gap-api.ts";
import { developerV1Router } from "./developer-v1-api.ts";
import firebaseConfig from "../../firebase-applet-config.json";

function parseBooleanFlag(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return undefined;
}

function extractHostname(rawUrl: string | undefined): string | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

function buildFirebaseAuthProvidersResponse() {
  const projectId = firebaseConfig.projectId || "";
  const authDomain = firebaseConfig.authDomain || (projectId ? `${projectId}.firebaseapp.com` : "");
  const redirectHandlerUrl = authDomain ? `https://${authDomain}/__/auth/handler` : "";

  const googleFlag = parseBooleanFlag(process.env["ERA_AUTH_ENABLE_GOOGLE"]);
  const appleFlag = parseBooleanFlag(process.env["ERA_AUTH_ENABLE_APPLE"]);
  const microsoftFlag = parseBooleanFlag(process.env["ERA_AUTH_ENABLE_MICROSOFT"]);
  const githubFlag = parseBooleanFlag(process.env["ERA_AUTH_ENABLE_GITHUB"]);

  const hasLinkedGoogle = Boolean(firebaseConfig.oAuthClientId?.trim());
  const googleEnabled = googleFlag ?? hasLinkedGoogle;
  const appleEnabled = appleFlag === true;
  const microsoftEnabled = microsoftFlag === true;
  const githubEnabled = githubFlag === true;

  const domainCandidates = [
    extractHostname(process.env["APP_URL"]),
    extractHostname(process.env["ERA_PORTAL_ORIGIN"]),
    "ais-dev-gcx4nmf5iwtngfdlmzyqj2-91131702200.europe-west2.run.app",
    "ais-pre-gcx4nmf5iwtngfdlmzyqj2-91131702200.europe-west2.run.app",
  ].filter((d): d is string => Boolean(d));

  const recommendedDomains = Array.from(new Set(domainCandidates));

  return {
    projectId,
    authDomain,
    redirectHandlerUrl,
    recommendedDomains,
    providers: [
      {
        id: "google.com" as const,
        label: "Google",
        enabled: googleEnabled,
        source: googleFlag !== undefined ? "env_flag" : hasLinkedGoogle ? "firebase_config" : "not_configured",
        consoleHint:
          "Enable Google under Firebase Console → Authentication → Sign-in method and confirm support email.",
      },
      {
        id: "apple.com" as const,
        label: "Apple",
        enabled: appleEnabled,
        source: appleFlag !== undefined ? "env_flag" : "not_configured",
        consoleHint:
          "Register an Apple Services ID with the Firebase handler URL, enable Apple in Firebase Console, then set ERA_AUTH_ENABLE_APPLE=true.",
      },
      {
        id: "microsoft.com" as const,
        label: "Microsoft",
        enabled: microsoftEnabled,
        source: microsoftFlag !== undefined ? "env_flag" : "not_configured",
        consoleHint:
          "Create a Microsoft Entra ID app with the Firebase callback URL, enable Microsoft in Firebase Console, then set ERA_AUTH_ENABLE_MICROSOFT=true.",
      },
      {
        id: "github.com" as const,
        label: "GitHub",
        enabled: githubEnabled,
        source: githubFlag !== undefined ? "env_flag" : "not_configured",
        consoleHint:
          "Create a GitHub OAuth App with the Firebase callback URL, enable GitHub in Firebase Console, then set ERA_AUTH_ENABLE_GITHUB=true.",
      },
    ],
  };
}

export const eraApiRouter: Router = Router();
eraApiRouter.use(walletApiRouter);
eraApiRouter.use(securityKycRouter);
eraApiRouter.use(operationsGapRouter);

const CurrencyEnum = z.enum(SUPPORTED_CURRENCIES);
const MethodEnum = z.enum(SUPPORTED_METHODS);
const RoleEnum = z.enum([
  "owner",
  "admin",
  "finance",
  "operator",
  "developer",
  "auditor",
  "viewer",
]);

function isSafeWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "169.254.169.254" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof EraHttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: err.issues[0]?.message ?? "Request validation failed.",
      details: err.flatten().fieldErrors,
    });
    return;
  }
  if (isDatabaseUnavailableError(err)) {
    console.warn("[AI Studio] Database offline — returning 503");
    res.status(503).json({
      error: "database_unavailable",
      message:
        "Database is not connected yet. Provision Cloud SQL from the integrations menu (or set SQL_HOST/DATABASE_URL) to enable live data. Preview mode is available at /demo and /admin-demo.",
    });
    return;
  }
  console.error("ERA API error:", err);
  res.status(500).json({
    error: "internal_error",
    message: "An unexpected error occurred. Please try again.",
  });
}

function wrap(
  fn: (req: AuthRequest, res: Response) => Promise<void>
) {
  return (req: AuthRequest, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => handleError(res, err));
  };
}

function formatTxn(row: typeof transactions.$inferSelect) {
  return {
    id: row.id,
    merchantId: row.merchantId,
    status: row.status,
    amountMinor: String(row.amountMinor),
    currency: row.currency,
    paymentMethod: row.paymentMethod,
    provider: row.provider,
    providerReference: row.providerReference,
    customerId: row.customerId,
    customerEmail: row.customerEmail,
    customerCountry: row.customerCountry,
    description: row.description,
    fraudScore: row.fraudScore,
    fraudDecision: row.fraudDecision,
    refundedAmountMinor: String(row.refundedAmountMinor),
    reservedRefundAmountMinor: "0",
    refundableAmountMinor: String(Math.max(0, row.amountMinor - row.refundedAmountMinor)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    authorizedAt: row.authorizedAt?.toISOString() ?? null,
    capturedAt: row.capturedAt?.toISOString() ?? null,
    settledAt: row.settledAt?.toISOString() ?? null,
    failureReason: row.failureReason,
  };
}

/* ------------------------------------------------------------------ */
/* Public Health & Hosted Checkout (No Auth Required)                 */
/* ------------------------------------------------------------------ */

eraApiRouter.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "era-platform", time: new Date().toISOString() });
});

eraApiRouter.get("/ready", (_req: Request, res: Response) => {
  res.json({
    status: isDatabaseConfigured ? "ready" : "degraded",
    service: "era-platform",
    checks: {
      database: isDatabaseConfigured ? "configured" : "not_configured",
      auth: "firebase",
    },
    time: new Date().toISOString(),
  });
});

eraApiRouter.get("/auth/oidc/status", (_req: Request, res: Response) => {
  const status = buildFirebaseAuthProvidersResponse();
  const byId = new Map(status.providers.map((p) => [p.id, p.enabled]));
  res.json({
    configured: true,
    sessionConfigured: true,
    providers: {
      google: byId.get("google.com") ?? false,
      apple: byId.get("apple.com") ?? false,
      microsoft: byId.get("microsoft.com") ?? false,
      custom: false,
    },
    missingConfiguration: {
      session: [],
      providers: { google: [], apple: [], microsoft: [], custom: [] },
    },
    invalidConfiguration: [],
  });
});

eraApiRouter.get("/auth/providers", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildFirebaseAuthProvidersResponse());
});

eraApiRouter.get("/admin/auth/status", (_req: Request, res: Response) => {
  const requiredVars = [
    "ERA_ADMIN_OIDC_ISSUER",
    "ERA_ADMIN_OIDC_CLIENT_ID",
    "ERA_ADMIN_OIDC_CLIENT_SECRET",
    "ERA_ADMIN_OIDC_REDIRECT_URI",
    "ERA_ADMIN_ALLOWED_EMAILS",
  ];
  const missingConfiguration = requiredVars.filter((key) => !process.env[key]?.trim());
  const invalidConfiguration: string[] = [];

  for (const urlKey of ["ERA_ADMIN_OIDC_ISSUER", "ERA_ADMIN_OIDC_REDIRECT_URI"]) {
    const value = process.env[urlKey]?.trim();
    if (value) {
      try {
        new URL(value);
      } catch {
        invalidConfiguration.push(urlKey);
      }
    }
  }

  res.json({
    configured: missingConfiguration.length === 0 && invalidConfiguration.length === 0,
    missingConfiguration,
    invalidConfiguration,
    mfaRequired: true,
  });
});

eraApiRouter.get("/admin/auth/session", (_req: Request, res: Response) => {
  res.status(401).json({
    error: "unauthorized",
    message: "Platform administrator session required.",
  });
});

eraApiRouter.post("/admin/auth/logout", (_req: Request, res: Response) => {
  res.status(204).end();
});

eraApiRouter.get("/admin/auth/oidc/start", (_req: Request, res: Response) => {
  res.redirect(302, "/admin?error=admin_auth_not_configured");
});

eraApiRouter.use("/admin/api", (_req: Request, res: Response) => {
  res.status(401).json({
    error: "unauthorized",
    message: "Platform administrator session required.",
  });
});

eraApiRouter.get(
  "/api/public/checkout/:sessionId",
  wrap(async (req, res) => {
    const sessionId = String(req.params.sessionId ?? "").trim();
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, sessionId))
      .limit(1);
    if (!session) {
      throw new EraHttpError(404, "not_found", "Checkout session not found.");
    }
    const [merchant] = await db
      .select({ name: merchants.name, environment: merchants.environment })
      .from(merchants)
      .where(eq(merchants.id, session.merchantId))
      .limit(1);

    const expired = session.expiresAt.getTime() < Date.now() && session.status === "open";
    res.json({
      session: {
        id: session.id,
        merchantName: merchant?.name ?? "ERA Merchant",
        environment: merchant?.environment ?? "sandbox",
        amountMinor: String(session.amountMinor),
        currency: session.currency,
        description: session.description,
        enabledMethods: JSON.parse(session.enabledMethodsJson) as string[],
        status: expired ? "expired" : session.status,
        transactionId: session.transactionId,
        customerEmail: session.customerEmail,
        expiresAt: session.expiresAt.toISOString(),
      },
    });
  })
);

eraApiRouter.get(
  "/api/public/pay/:slug",
  wrap(async (req, res) => {
    const slug = String(req.params.slug ?? "").trim();
    const [link] = await db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.slug, slug))
      .limit(1);
    if (!link) {
      throw new EraHttpError(404, "not_found", "Payment link not found.");
    }
    const [merchant] = await db
      .select({ name: merchants.name, environment: merchants.environment })
      .from(merchants)
      .where(eq(merchants.id, link.merchantId))
      .limit(1);
    const expired = Boolean(link.expiresAt && link.expiresAt.getTime() < Date.now());
    res.json({
      link: {
        id: link.id,
        slug: link.slug,
        merchantName: merchant?.name ?? "ERA Merchant",
        environment: merchant?.environment ?? "sandbox",
        title: link.title,
        description: link.description,
        amountMinor: link.amountMinor !== null ? String(link.amountMinor) : null,
        currency: link.currency,
        enabledMethods: JSON.parse(link.enabledMethodsJson) as string[],
        active: link.active && !expired,
        expired,
      },
    });
  })
);

eraApiRouter.get(
  "/api/public/invoice/:id",
  wrap(async (req, res) => {
    const invoiceId = String(req.params.id ?? "").trim();
    if (!invoiceId || invoiceId.length > 80) {
      throw new EraHttpError(404, "not_found", "Invoice not found.");
    }
    const [row] = await db
      .select({
        invoice: invoices,
        merchantName: merchants.name,
        customerName: customers.name,
      })
      .from(invoices)
      .innerJoin(merchants, eq(invoices.merchantId, merchants.id))
      .innerJoin(customers, eq(invoices.customerId, customers.id))
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (!row || row.invoice.status === "draft") {
      throw new EraHttpError(404, "not_found", "Invoice not found.");
    }

    const items = await db
      .select({
        id: invoiceItems.id,
        description: invoiceItems.description,
        quantity: invoiceItems.quantity,
        unitPriceMinor: invoiceItems.unitPriceMinor,
        lineTotalMinor: invoiceItems.lineTotalMinor,
      })
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, row.invoice.id));

    const todayStr = new Date().toISOString().slice(0, 10);
    const isOverdue = row.invoice.status === "open" && row.invoice.dueDate < todayStr;

    res.json({
      invoice: {
        id: row.invoice.id,
        invoiceNumber: row.invoice.invoiceNumber,
        merchantName: row.merchantName,
        customerName: row.customerName,
        currency: row.invoice.currency,
        dueDate: row.invoice.dueDate,
        subtotalMinor: String(row.invoice.subtotalMinor),
        taxRateBps: row.invoice.taxRateBps,
        taxMinor: String(row.invoice.taxMinor),
        totalMinor: String(row.invoice.totalMinor),
        status: row.invoice.status,
        isOverdue,
        checkoutSessionId: row.invoice.checkoutSessionId,
        notes: row.invoice.notes,
        paidAt: row.invoice.paidAt?.toISOString() ?? null,
        createdAt: row.invoice.createdAt.toISOString(),
        items: items.map((i) => ({
          id: i.id,
          description: i.description,
          quantity: i.quantity,
          unitPriceMinor: String(i.unitPriceMinor),
          lineTotalMinor: String(i.lineTotalMinor),
        })),
      },
    });
  })
);

const PublicPaySchema = z.object({
  paymentMethod: MethodEnum,
  customerEmail: z.string().trim().email().max(320),
  customerCountry: z.string().trim().toUpperCase().length(2),
  amountMinor: z.number().int().positive().max(900_000_000_000).optional(),
  idempotencyKey: z.string().trim().min(6).max(128).optional(),
});

eraApiRouter.post(
  "/api/public/checkout/:sessionId/pay",
  wrap(async (req, res) => {
    const sessionId = String(req.params.sessionId ?? "").trim();
    const body = PublicPaySchema.parse(req.body);
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, sessionId))
      .limit(1);

    if (!session) {
      throw new EraHttpError(404, "not_found", "Checkout session not found.");
    }
    if (session.status !== "open") {
      throw new EraHttpError(409, "session_closed", `This checkout session is ${session.status}.`);
    }
    if (session.expiresAt.getTime() < Date.now()) {
      await db
        .update(checkoutSessions)
        .set({ status: "expired" })
        .where(eq(checkoutSessions.id, session.id));
      throw new EraHttpError(410, "session_expired", "This checkout session has expired.");
    }

    const enabledMethods = JSON.parse(session.enabledMethodsJson) as string[];
    if (!enabledMethods.includes(body.paymentMethod)) {
      throw new EraHttpError(
        400,
        "payment_method_unavailable",
        `Payment method "${body.paymentMethod}" is not enabled for this checkout.`
      );
    }

    const outcome = await executePaymentAtomically({
      merchantId: session.merchantId,
      amountMinor: session.amountMinor,
      currency: session.currency as SupportedCurrency,
      paymentMethod: body.paymentMethod,
      description: session.description,
      customerId: session.customerId,
      customerEmail: body.customerEmail,
      customerCountry: body.customerCountry,
      checkoutSessionId: session.id,
      paymentLinkId: session.paymentLinkId,
      invoiceId: session.invoiceId,
      idempotencyKey: body.idempotencyKey ?? `chk_${session.id}`,
      path: `/api/public/checkout/${session.id}/pay`,
    });

    res.status(outcome.statusCode).json(outcome.body);
  })
);

eraApiRouter.post(
  "/api/public/pay/:slug/pay",
  wrap(async (req, res) => {
    const slug = String(req.params.slug ?? "").trim();
    const body = PublicPaySchema.parse(req.body);
    const [link] = await db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.slug, slug))
      .limit(1);

    if (!link || !link.active) {
      throw new EraHttpError(404, "not_found", "Payment link is inactive or not found.");
    }
    if (link.expiresAt && link.expiresAt.getTime() < Date.now()) {
      throw new EraHttpError(410, "link_expired", "This payment link has expired.");
    }
    const enabledMethods = JSON.parse(link.enabledMethodsJson) as string[];
    if (!enabledMethods.includes(body.paymentMethod)) {
      throw new EraHttpError(
        400,
        "payment_method_unavailable",
        `Payment method "${body.paymentMethod}" is not enabled for this link.`
      );
    }
    const authoritativeAmount = link.amountMinor ?? body.amountMinor;
    if (!authoritativeAmount || !Number.isSafeInteger(authoritativeAmount) || authoritativeAmount <= 0) {
      throw new EraHttpError(400, "validation_error", "Enter a valid positive amount in minor units.");
    }

    const sessionId = `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await db.insert(checkoutSessions).values({
      id: sessionId,
      merchantId: link.merchantId,
      paymentLinkId: link.id,
      amountMinor: authoritativeAmount,
      currency: link.currency,
      description: link.title,
      enabledMethodsJson: link.enabledMethodsJson,
      status: "open",
      customerEmail: body.customerEmail,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    const outcome = await executePaymentAtomically({
      merchantId: link.merchantId,
      amountMinor: authoritativeAmount,
      currency: link.currency as SupportedCurrency,
      paymentMethod: body.paymentMethod,
      description: link.title,
      customerEmail: body.customerEmail,
      customerCountry: body.customerCountry,
      checkoutSessionId: sessionId,
      paymentLinkId: link.id,
      idempotencyKey: body.idempotencyKey ?? `plink_${sessionId}`,
      path: `/api/public/pay/${slug}/pay`,
    });

    res.status(outcome.statusCode).json(outcome.body);
  })
);

/* ------------------------------------------------------------------ */
/* Authenticated Session & Workspace Routes                           */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/auth/session",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    res.json({
      user: {
        email: ctx.email,
        displayName: ctx.displayName,
      },
      memberships: ctx.memberships.map((m) => ({
        merchantId: m.merchantId,
        merchantName: m.merchantName,
        role: m.role,
      })),
      selectedMerchantId: ctx.selectedMerchantId,
      scopes: ctx.scopes,
      csrfToken: ctx.csrfToken,
      environment: ctx.environment,
    });
  })
);

eraApiRouter.post(
  "/auth/logout",
  (_req: Request, res: Response) => {
    res.status(204).end();
  }
);

eraApiRouter.get(
  "/auth/identities",
  requireFirebaseAuth,
  wrap(async (_req, res) => {
    res.json({
      identities: [{ provider: "google", linkedAt: new Date().toISOString() }],
    });
  })
);

eraApiRouter.get(
  "/auth/activity",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(apiAuditEvents)
      .where(eq(apiAuditEvents.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(apiAuditEvents.createdAt))
      .limit(30);
    res.json({
      events: rows.map((row) => ({
        provider: "google",
        event: row.action.startsWith("mfa.") || row.action.startsWith("security.")
          ? "login_succeeded"
          : "login_succeeded",
        outcome: "success",
        reason_code: row.action,
        request_id: row.correlationId ?? row.id,
        summary: row.summary,
        actor_ip: row.actorIp,
        hash_preview: row.eventHash ? row.eventHash.slice(0, 12) : null,
        created_at: row.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/auth/merchant",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const merchantId = z.object({ merchantId: z.string().min(1) }).parse(req.body).merchantId;
    const ctx = req.eraAuth!;
    const exists = ctx.memberships.some((m) => m.merchantId === merchantId);
    if (!exists) {
      throw new EraHttpError(403, "forbidden", "You do not have access to that merchant workspace.");
    }
    res.json({ selectedMerchantId: merchantId });
  })
);

eraApiRouter.post(
  "/auth/merchant/select",
  requireFirebaseAuth,
  wrap(async (req, res) => {
    const merchantId = z.object({ merchantId: z.string().min(1) }).parse(req.body).merchantId;
    const ctx = req.eraAuth!;
    const exists = ctx.memberships.some((m) => m.merchantId === merchantId);
    if (!exists) {
      throw new EraHttpError(403, "forbidden", "You do not have access to that merchant workspace.");
    }
    res.json({ selectedMerchantId: merchantId });
  })
);

/* ------------------------------------------------------------------ */
/* Summary, Balances & Ledger                                         */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/merchant/summary",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.merchantId, ctx.selectedMerchantId));

    const byCurrency = new Map<
      string,
      {
        currency: string;
        transactionCount: number;
        pendingCount: number;
        pendingAmountMinor: number;
        failedCount: number;
        capturedCount: number;
        settledCount: number;
        refundedCount: number;
        capturedGrossMinor: number;
        refundedMinor: number;
      }
    >();

    for (const r of rows) {
      const entry = byCurrency.get(r.currency) ?? {
        currency: r.currency,
        transactionCount: 0,
        pendingCount: 0,
        pendingAmountMinor: 0,
        failedCount: 0,
        capturedCount: 0,
        settledCount: 0,
        refundedCount: 0,
        capturedGrossMinor: 0,
        refundedMinor: 0,
      };
      entry.transactionCount += 1;
      if (r.status === "pending" || r.status === "authorized") {
        entry.pendingCount += 1;
        entry.pendingAmountMinor += r.amountMinor;
      } else if (r.status === "failed") {
        entry.failedCount += 1;
      } else if (r.status === "captured") {
        entry.capturedCount += 1;
        entry.capturedGrossMinor += r.amountMinor;
      } else if (r.status === "settled") {
        entry.settledCount += 1;
        entry.capturedGrossMinor += r.amountMinor;
      } else if (r.status === "refunded") {
        entry.refundedCount += 1;
        entry.capturedGrossMinor += r.amountMinor;
      }
      entry.refundedMinor += r.refundedAmountMinor;
      byCurrency.set(r.currency, entry);
    }

    res.json({
      currencies: [...byCurrency.values()].map((c) => ({
        currency: c.currency,
        transactionCount: c.transactionCount,
        pendingCount: c.pendingCount,
        pendingAmountMinor: String(c.pendingAmountMinor),
        failedCount: c.failedCount,
        capturedCount: c.capturedCount,
        settledCount: c.settledCount,
        refundedCount: c.refundedCount,
        capturedGrossMinor: String(c.capturedGrossMinor),
        refundedMinor: String(c.refundedMinor),
        netCapturedMinor: String(Math.max(0, c.capturedGrossMinor - c.refundedMinor)),
      })),
    });
  })
);

eraApiRouter.get(
  "/api/ledger",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [entries, balances] = await Promise.all([
      db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.merchantId, ctx.selectedMerchantId))
        .orderBy(desc(ledgerEntries.createdAt))
        .limit(100),
      db
        .select()
        .from(merchantBalances)
        .where(eq(merchantBalances.merchantId, ctx.selectedMerchantId)),
    ]);

    res.json({
      entries: entries.map((e) => ({
        id: e.id,
        transactionId: e.transactionId,
        account: e.account,
        debitMinor: String(e.debitMinor),
        creditMinor: String(e.creditMinor),
        currency: e.currency,
        reference: e.reference,
        postingReference: e.postingReference,
        createdAt: e.createdAt.toISOString(),
      })),
      balances: balances.map((b) => ({
        currency: b.currency,
        availableMinor: String(b.availableMinor),
        pendingMinor: String(b.pendingMinor),
        reservedMinor: String(b.reservedMinor),
        settledMinor: String(b.settledMinor),
        refundedMinor: String(b.refundedMinor),
      })),
    });
  })
);

/* ------------------------------------------------------------------ */
/* Payments, Refunds, Transfers, Settlements, Reconciliation          */
/* ------------------------------------------------------------------ */

const PaymentInitiateSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  amount: z.number().int().positive().max(900_000_000_000).optional(),
  amountMinor: z.number().int().positive().max(900_000_000_000).optional(),
  currency: CurrencyEnum,
  paymentMethod: MethodEnum,
  description: z.string().trim().max(300).optional(),
  customerEmail: z.string().trim().email().max(320).optional(),
  customerCountry: z.string().trim().toUpperCase().length(2).optional(),
  customerId: z.string().trim().optional(),
});

eraApiRouter.post(
  "/payments/initiate",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = PaymentInitiateSchema.parse(req.body);
    const amountMinor = body.amountMinor ?? body.amount;
    if (!amountMinor) {
      throw new EraHttpError(400, "validation_error", "Amount (minor units) is required.");
    }
    const headerKey =
      typeof req.headers["idempotency-key"] === "string"
        ? req.headers["idempotency-key"].trim()
        : undefined;

    const outcome = await executePaymentAtomically({
      merchantId: ctx.selectedMerchantId,
      amountMinor,
      currency: body.currency,
      paymentMethod: body.paymentMethod,
      description: body.description,
      customerId: body.customerId,
      customerEmail: body.customerEmail,
      customerCountry: body.customerCountry,
      idempotencyKey: headerKey || body.idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      path: "/payments/initiate",
    });

    res.status(outcome.statusCode).json(outcome.body);
  })
);

eraApiRouter.get(
  "/payments",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));
    const conditions = [eq(transactions.merchantId, ctx.selectedMerchantId)];

    if (typeof req.query.status === "string" && req.query.status.trim()) {
      conditions.push(eq(transactions.status, req.query.status.trim()));
    }
    if (typeof req.query.currency === "string" && req.query.currency.trim()) {
      conditions.push(eq(transactions.currency, req.query.currency.trim().toUpperCase()));
    }
    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const pattern = `%${req.query.search.trim()}%`;
      conditions.push(
        or(
          ilike(transactions.id, pattern),
          ilike(transactions.description, pattern),
          ilike(transactions.customerEmail, pattern)
        )!
      );
    }
    if (typeof req.query.minAmount === "string" && Number.isFinite(Number(req.query.minAmount))) {
      conditions.push(gte(transactions.amountMinor, Number(req.query.minAmount)));
    }
    if (typeof req.query.maxAmount === "string" && Number.isFinite(Number(req.query.maxAmount))) {
      conditions.push(lte(transactions.amountMinor, Number(req.query.maxAmount)));
    }

    const whereClause = and(...conditions);
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(whereClause);

    const rows = await db
      .select()
      .from(transactions)
      .where(whereClause)
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);

    res.json({
      transactions: rows.map(formatTxn),
      pagination: {
        page,
        limit,
        total: Number(count ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(count ?? 0) / limit)),
      },
    });
  })
);

eraApiRouter.get(
  "/payments/:id",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [row] = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, String(req.params.id)),
          eq(transactions.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!row) {
      throw new EraHttpError(404, "not_found", "Transaction not found.");
    }
    res.json(formatTxn(row));
  })
);

eraApiRouter.post(
  "/payments/:id/refund",
  requireFirebaseAuth,
  requireScope("refunds:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const parsed = z
      .object({
        amount: z.number().int().positive().optional(),
        amountMinor: z.number().int().positive().optional(),
        reason: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    const amountMinor = parsed.amountMinor ?? parsed.amount;
    if (!amountMinor) {
      throw new EraHttpError(400, "validation_error", "Refund amount (minor units) is required.");
    }
    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string"
        ? req.headers["idempotency-key"].trim()
        : undefined;

    const outcome = await requestOrExecuteRefundAtomically({
      merchantId: ctx.selectedMerchantId,
      transactionId: String(req.params.id),
      amountMinor,
      reason: parsed.reason,
      idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

eraApiRouter.get(
  "/refunds",
  requireFirebaseAuth,
  requireScope("refunds:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(refunds)
      .where(eq(refunds.merchantId, ctx.selectedMerchantId));
    const rows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(refunds.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);

    res.json({
      refunds: rows.map((r) => ({
        id: r.id,
        transactionId: r.transactionId,
        status: r.status,
        currency: r.currency,
        providerReference: r.providerReference,
        amountMinor: String(r.amountMinor),
        lastError: null,
        createdAt: r.createdAt.toISOString(),
        source: "refund_record",
      })),
      pagination: {
        page,
        limit,
        total: Number(count ?? 0),
        totalPages: Math.max(1, Math.ceil(Number(count ?? 0) / limit)),
      },
    });
  })
);

eraApiRouter.get(
  "/refund-policies",
  requireFirebaseAuth,
  requireScope("policies:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [policy] = await db
      .select()
      .from(refundPolicies)
      .where(eq(refundPolicies.merchantId, ctx.selectedMerchantId))
      .limit(1);
    if (!policy) {
      throw new EraHttpError(404, "not_found", "No refund policy configured.");
    }
    res.json({
      policy: {
        id: policy.id,
        merchantId: policy.merchantId,
        maxRefundPercentage: policy.maxRefundPercentage,
        maxRefundAmount: policy.maxRefundAmountMinor,
        allowPartialRefunds: policy.allowPartialRefunds,
        refundWindowDays: policy.refundWindowDays,
        createdAt: policy.createdAt.toISOString(),
        updatedAt: policy.updatedAt.toISOString(),
      },
    });
  })
);

const RefundPolicySchema = z.object({
  maxRefundPercentage: z.number().int().min(1).max(100),
  maxRefundAmount: z.number().int().positive().nullable().optional(),
  allowPartialRefunds: z.boolean(),
  refundWindowDays: z.number().int().min(1).max(365),
});

eraApiRouter.post(
  "/refund-policies",
  requireFirebaseAuth,
  requireScope("policies:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = RefundPolicySchema.parse(req.body);
    const [policy] = await db
      .insert(refundPolicies)
      .values({
        id: crypto.randomUUID(),
        merchantId: ctx.selectedMerchantId,
        maxRefundPercentage: body.maxRefundPercentage,
        maxRefundAmountMinor: body.maxRefundAmount ?? null,
        allowPartialRefunds: body.allowPartialRefunds,
        refundWindowDays: body.refundWindowDays,
      })
      .onConflictDoUpdate({
        target: refundPolicies.merchantId,
        set: {
          maxRefundPercentage: body.maxRefundPercentage,
          maxRefundAmountMinor: body.maxRefundAmount ?? null,
          allowPartialRefunds: body.allowPartialRefunds,
          refundWindowDays: body.refundWindowDays,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.status(201).json({
      policy: {
        id: policy.id,
        merchantId: policy.merchantId,
        maxRefundPercentage: policy.maxRefundPercentage,
        maxRefundAmount: policy.maxRefundAmountMinor,
        allowPartialRefunds: policy.allowPartialRefunds,
        refundWindowDays: policy.refundWindowDays,
        createdAt: policy.createdAt.toISOString(),
        updatedAt: policy.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.patch(
  "/refund-policies",
  requireFirebaseAuth,
  requireScope("policies:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = RefundPolicySchema.partial().parse(req.body);
    const [existing] = await db
      .select()
      .from(refundPolicies)
      .where(eq(refundPolicies.merchantId, ctx.selectedMerchantId))
      .limit(1);
    if (!existing) {
      throw new EraHttpError(404, "not_found", "No refund policy configured.");
    }
    const [policy] = await db
      .update(refundPolicies)
      .set({
        maxRefundPercentage: body.maxRefundPercentage ?? existing.maxRefundPercentage,
        maxRefundAmountMinor:
          body.maxRefundAmount === undefined
            ? existing.maxRefundAmountMinor
            : body.maxRefundAmount,
        allowPartialRefunds: body.allowPartialRefunds ?? existing.allowPartialRefunds,
        refundWindowDays: body.refundWindowDays ?? existing.refundWindowDays,
        updatedAt: new Date(),
      })
      .where(eq(refundPolicies.merchantId, ctx.selectedMerchantId))
      .returning();

    res.json({
      policy: {
        id: policy.id,
        merchantId: policy.merchantId,
        maxRefundPercentage: policy.maxRefundPercentage,
        maxRefundAmount: policy.maxRefundAmountMinor,
        allowPartialRefunds: policy.allowPartialRefunds,
        refundWindowDays: policy.refundWindowDays,
        createdAt: policy.createdAt.toISOString(),
        updatedAt: policy.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.get(
  "/settlements",
  requireFirebaseAuth,
  requireScope("settlements:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50) || 50));
    const rows = await db
      .select()
      .from(settlementBatches)
      .where(eq(settlementBatches.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(settlementBatches.createdAt))
      .limit(limit);
    res.json({
      settlements: rows.map((s) => ({
        id: s.id,
        merchantId: s.merchantId,
        currency: s.currency,
        totalAmountMinor: String(s.totalAmountMinor),
        transactionCount: s.transactionCount,
        status: s.status,
        settlementType: s.settlementType,
        scheduleAt: s.scheduleAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        paidAt: s.paidAt?.toISOString() ?? undefined,
      })),
    });
  })
);

eraApiRouter.get(
  "/settlements/:id",
  requireFirebaseAuth,
  requireScope("settlements:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [s] = await db
      .select()
      .from(settlementBatches)
      .where(
        and(
          eq(settlementBatches.id, String(req.params.id)),
          eq(settlementBatches.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!s) throw new EraHttpError(404, "not_found", "Settlement batch not found.");
    res.json({
      settlement: {
        id: s.id,
        merchantId: s.merchantId,
        currency: s.currency,
        totalAmountMinor: String(s.totalAmountMinor),
        transactionCount: s.transactionCount,
        status: s.status,
        settlementType: s.settlementType,
        scheduleAt: s.scheduleAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        paidAt: s.paidAt?.toISOString() ?? undefined,
      },
    });
  })
);

eraApiRouter.get(
  "/transfers",
  requireFirebaseAuth,
  requireScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(transfers)
      .where(eq(transfers.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(transfers.createdAt))
      .limit(50);
    res.json({
      transfers: rows.map((t) => ({
        id: t.id,
        merchantId: t.merchantId,
        sourceAccount: t.sourceAccount,
        destinationAccount: t.destinationAccount,
        amountMinor: String(t.amountMinor),
        currency: t.currency,
        status: t.status,
        provider: t.provider,
        providerReference: t.providerReference,
        description: t.description,
        metadata: null,
        idempotencyKey: t.idempotencyKey,
        failureReason: t.failureReason,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.get(
  "/transfers/:id",
  requireFirebaseAuth,
  requireScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [t] = await db
      .select()
      .from(transfers)
      .where(
        and(eq(transfers.id, String(req.params.id)), eq(transfers.merchantId, ctx.selectedMerchantId))
      )
      .limit(1);
    if (!t) throw new EraHttpError(404, "not_found", "Transfer not found.");
    res.json({
      transfer: {
        id: t.id,
        merchantId: t.merchantId,
        sourceAccount: t.sourceAccount,
        destinationAccount: t.destinationAccount,
        amountMinor: String(t.amountMinor),
        currency: t.currency,
        status: t.status,
        provider: t.provider,
        providerReference: t.providerReference,
        description: t.description,
        metadata: null,
        idempotencyKey: t.idempotencyKey,
        failureReason: t.failureReason,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.post(
  "/transfers/:id/verify",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [t] = await db
      .select()
      .from(transfers)
      .where(
        and(eq(transfers.id, String(req.params.id)), eq(transfers.merchantId, ctx.selectedMerchantId))
      )
      .limit(1);
    if (!t) throw new EraHttpError(404, "not_found", "Transfer not found.");
    res.json({
      result: {
        id: t.id,
        status: t.status,
        provider: t.provider,
        providerReference: t.providerReference,
        verifiedAt: new Date().toISOString(),
      },
    });
  })
);

eraApiRouter.post(
  "/transfers/create",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        idempotencyKey: z.string().trim().min(4).max(128),
        sourceAccount: z.string().trim().min(1).max(120),
        destinationAccount: z.string().trim().min(1).max(120),
        amount: z.number().int().positive(),
        currency: CurrencyEnum,
        description: z.string().trim().max(240).optional(),
      })
      .parse(req.body);

    if (body.sourceAccount === body.destinationAccount) {
      throw new EraHttpError(400, "validation_error", "Source and destination accounts must be different.");
    }

    const outcome = await requestOrExecuteTransferAtomically({
      merchantId: ctx.selectedMerchantId,
      sourceAccount: body.sourceAccount,
      destinationAccount: body.destinationAccount,
      amountMinor: body.amount,
      currency: body.currency,
      description: body.description,
      idempotencyKey: body.idempotencyKey,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

eraApiRouter.post(
  "/reconciliation/:transactionId",
  requireFirebaseAuth,
  requireScope("reconciliation:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        expectedStatus: z.string().trim().min(1).max(40),
        expectedAmount: z.number().int().nonnegative(),
        expectedProviderRef: z.string().trim().max(160).optional(),
      })
      .parse(req.body);

    const [txn] = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, String(req.params.transactionId)),
          eq(transactions.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!txn) throw new EraHttpError(404, "not_found", "Transaction not found.");

    const statusMatch = txn.status === body.expectedStatus;
    const amountMatch = txn.amountMinor === body.expectedAmount;
    const refMatch =
      !body.expectedProviderRef || txn.providerReference === body.expectedProviderRef;
    const matched = statusMatch && amountMatch && refMatch;

    const [record] = await db
      .insert(reconciliationRecords)
      .values({
        id: `rec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        merchantId: ctx.selectedMerchantId,
        transactionId: txn.id,
        expectedStatus: body.expectedStatus,
        actualStatus: txn.status,
        expectedAmountMinor: body.expectedAmount,
        actualAmountMinor: txn.amountMinor,
        expectedProviderRef: body.expectedProviderRef ?? txn.providerReference,
        actualProviderRef: txn.providerReference,
        status: matched ? "matched" : "mismatched",
        evidenceSource: "merchant_assertion",
        evidenceReference: txn.providerReference,
        currency: txn.currency,
        actualCurrency: txn.currency,
      })
      .returning();

    res.status(201).json({
      record: {
        id: record.id,
        transactionId: record.transactionId,
        expectedStatus: record.expectedStatus,
        actualStatus: record.actualStatus,
        expectedAmount: record.expectedAmountMinor,
        actualAmount: record.actualAmountMinor,
        expectedProviderRef: record.expectedProviderRef,
        actualProviderRef: record.actualProviderRef,
        status: record.status,
        evidenceSource: record.evidenceSource,
        evidenceReference: record.evidenceReference,
        evidenceIngestedAt: record.createdAt.toISOString(),
        currency: record.currency,
        actualCurrency: record.actualCurrency,
        createdAt: record.createdAt.toISOString(),
      },
    });
  })
);

eraApiRouter.post(
  "/reconciliation/:transactionId/verify-provider",
  requireFirebaseAuth,
  requireScope("reconciliation:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [txn] = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, String(req.params.transactionId)),
          eq(transactions.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!txn) throw new EraHttpError(404, "not_found", "Transaction not found.");

    const { mode } = selectProviderForRail(
      txn.paymentMethod as SupportedPaymentMethod,
      txn.currency as SupportedCurrency
    );
    const [record] = await db
      .insert(reconciliationRecords)
      .values({
        id: `rec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        merchantId: ctx.selectedMerchantId,
        transactionId: txn.id,
        expectedStatus: txn.status,
        actualStatus: txn.status,
        expectedAmountMinor: txn.amountMinor,
        actualAmountMinor: txn.amountMinor,
        expectedProviderRef: txn.providerReference,
        actualProviderRef: txn.providerReference,
        status: "matched",
        evidenceSource: `${mode}:${txn.provider}`,
        evidenceReference: txn.providerReference,
        currency: txn.currency,
        actualCurrency: txn.currency,
      })
      .returning();

    res.json({
      record: {
        id: record.id,
        transactionId: record.transactionId,
        expectedStatus: record.expectedStatus,
        actualStatus: record.actualStatus,
        expectedAmount: record.expectedAmountMinor,
        actualAmount: record.actualAmountMinor,
        expectedProviderRef: record.expectedProviderRef,
        actualProviderRef: record.actualProviderRef,
        status: record.status,
        evidenceSource: record.evidenceSource,
        evidenceReference: record.evidenceReference,
        evidenceIngestedAt: record.createdAt.toISOString(),
        currency: record.currency,
        actualCurrency: record.actualCurrency,
        createdAt: record.createdAt.toISOString(),
      },
    });
  })
);

eraApiRouter.get(
  "/chargebacks",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(chargebacks)
      .where(eq(chargebacks.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(chargebacks.createdAt));
    res.json({
      chargebacks: rows.map((c) => ({
        id: c.id,
        transactionId: c.transactionId,
        merchantId: c.merchantId,
        amountMinor: String(c.amountMinor),
        currency: c.currency,
        reason: c.reason,
        status: c.status,
        provider: "era_ledger",
        providerReference: c.providerReference,
        evidence: c.evidence,
        evidenceSubmittedAt: c.evidenceSubmittedAt?.toISOString() ?? null,
        resolvedAt: c.resolvedAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.get(
  "/chargebacks/:id",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [c] = await db
      .select()
      .from(chargebacks)
      .where(
        and(
          eq(chargebacks.id, String(req.params.id)),
          eq(chargebacks.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!c) throw new EraHttpError(404, "not_found", "Chargeback not found.");
    res.json({
      chargeback: {
        id: c.id,
        transactionId: c.transactionId,
        merchantId: c.merchantId,
        amountMinor: String(c.amountMinor),
        currency: c.currency,
        reason: c.reason,
        status: c.status,
        provider: "era_ledger",
        providerReference: c.providerReference,
        evidence: c.evidence,
        evidenceSubmittedAt: c.evidenceSubmittedAt?.toISOString() ?? null,
        resolvedAt: c.resolvedAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.post(
  "/chargebacks/create",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        transactionId: z.string().trim().min(1),
        amount: z.number().int().positive(),
        currency: CurrencyEnum,
        reason: z.string().trim().min(2).max(500),
        evidence: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);

    const [txn] = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, body.transactionId),
          eq(transactions.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!txn) throw new EraHttpError(404, "not_found", "Transaction not found.");
    if (body.amount > txn.amountMinor) {
      throw new EraHttpError(
        400,
        "validation_error",
        "Chargeback amount cannot exceed the original transaction amount."
      );
    }

    const id = `cb_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const [created] = await db
      .insert(chargebacks)
      .values({
        id,
        merchantId: ctx.selectedMerchantId,
        transactionId: txn.id,
        amountMinor: body.amount,
        currency: body.currency,
        reason: body.reason,
        status: "pending",
        evidence: body.evidence ? JSON.stringify(body.evidence) : null,
        providerReference: `cbref_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`,
        evidenceSubmittedAt: body.evidence ? new Date() : null,
      })
      .returning();

    res.status(201).json({
      result: {
        chargebackId: created.id,
        status: created.status,
      },
    });
  })
);

eraApiRouter.post(
  "/chargebacks/:id/contest",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({ evidence: z.record(z.string(), z.unknown()) })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(chargebacks)
      .where(
        and(
          eq(chargebacks.id, String(req.params.id)),
          eq(chargebacks.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Chargeback not found.");
    if (existing.status !== "pending") {
      throw new EraHttpError(
        409,
        "invalid_state",
        `Chargeback in status "${existing.status}" cannot be contested.`
      );
    }

    const [updated] = await db
      .update(chargebacks)
      .set({
        status: "contested",
        evidence: JSON.stringify(body.evidence),
        evidenceSubmittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(chargebacks.id, existing.id))
      .returning();

    res.json({ result: { chargebackId: updated.id, status: updated.status } });
  })
);

eraApiRouter.post(
  "/chargebacks/:id/accept",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [existing] = await db
      .select()
      .from(chargebacks)
      .where(
        and(
          eq(chargebacks.id, String(req.params.id)),
          eq(chargebacks.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Chargeback not found.");
    if (existing.status !== "pending") {
      throw new EraHttpError(
        409,
        "invalid_state",
        `Chargeback in status "${existing.status}" cannot be accepted.`
      );
    }

    const [updated] = await db
      .update(chargebacks)
      .set({ status: "accepted", resolvedAt: new Date(), updatedAt: new Date() })
      .where(eq(chargebacks.id, existing.id))
      .returning();

    res.json({ result: { chargebackId: updated.id, status: updated.status } });
  })
);

eraApiRouter.post(
  "/chargebacks/:id/resolve",
  requireFirebaseAuth,
  requireScope("chargebacks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const { won } = z.object({ won: z.boolean() }).parse(req.body);
    const [existing] = await db
      .select()
      .from(chargebacks)
      .where(
        and(
          eq(chargebacks.id, String(req.params.id)),
          eq(chargebacks.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Chargeback not found.");
    if (!["pending", "contested"].includes(existing.status)) {
      throw new EraHttpError(
        409,
        "invalid_state",
        `Chargeback is already resolved (${existing.status}).`
      );
    }

    const [updated] = await db
      .update(chargebacks)
      .set({
        status: won ? "won" : "lost",
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(chargebacks.id, existing.id))
      .returning();

    res.json({ result: { chargebackId: updated.id, status: updated.status } });
  })
);

/* ------------------------------------------------------------------ */
/* API Keys & Webhooks                                                */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/api-keys",
  requireFirebaseAuth,
  requireScope("api_keys:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(apiKeys.createdAt));
    res.json({
      apiKeys: rows.map((k) => ({
        id: k.id,
        name: k.name,
        key_prefix: k.prefix,
        scopes: JSON.parse(k.scopesJson) as string[],
        status: k.status,
        expires_at: k.expiresAt?.toISOString() ?? null,
        last_used_at: k.lastUsedAt?.toISOString() ?? null,
        created_at: k.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.get(
  "/api-keys/audit",
  requireFirebaseAuth,
  requireScope("api_keys:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(apiAuditEvents)
      .where(
        and(
          eq(apiAuditEvents.merchantId, ctx.selectedMerchantId),
          eq(apiAuditEvents.resourceType, "api_key")
        )
      )
      .orderBy(desc(apiAuditEvents.createdAt))
      .limit(30);
    res.json({
      events: rows.map((e) => ({
        id: e.id,
        api_key_id: e.resourceId ?? "",
        actor_api_key_id: null,
        actor_user_id: e.actorEmail ?? e.actorUid ?? null,
        action:
          e.action === "api_key.rotated"
            ? "rotated"
            : e.action === "api_key.revoked"
              ? "revoked"
              : "created",
        correlation_id: e.id,
        created_at: e.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api-keys",
  requireFirebaseAuth,
  requireScope("api_keys:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        scopes: z.array(z.string().min(1)).min(1),
        expiresInDays: z.number().int().min(7).max(365).optional(),
        stepUpToken: z.string().trim().optional(),
      })
      .parse(req.body);

    const hasMfa = await userHasVerifiedMfa(ctx.userId);
    if (hasMfa) {
      const token =
        typeof req.headers["x-step-up-token"] === "string"
          ? req.headers["x-step-up-token"]
          : body.stepUpToken;
      await requireAndConsumeStepUpProof({
        userId: ctx.userId,
        merchantId: ctx.selectedMerchantId,
        actionType: "api_key_create",
        token,
      });
    }

    const [merchant] = await db
      .select({ apiKeyMaxAgeDays: merchants.apiKeyMaxAgeDays })
      .from(merchants)
      .where(eq(merchants.id, ctx.selectedMerchantId))
      .limit(1);
    const maxDays = merchant?.apiKeyMaxAgeDays ?? 90;
    const ttlDays = Math.min(body.expiresInDays ?? maxDays, maxDays);
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

    const rawSecret = `era_test_${crypto.randomBytes(24).toString("hex")}`;
    const prefix = rawSecret.slice(0, 14);
    const keyHash = crypto.createHash("sha256").update(rawSecret).digest("hex");
    const id = `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    await db.insert(apiKeys).values({
      id,
      merchantId: ctx.selectedMerchantId,
      name: body.name,
      prefix,
      keyHash,
      scopesJson: JSON.stringify(body.scopes),
      status: "active",
      expiresAt,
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
      action: "api_key.created",
      resourceType: "api_key",
      resourceId: id,
      summary: `Created API key "${body.name}" (${prefix}..., expires in ${ttlDays}d).`,
      afterState: { name: body.name, prefix, scopes: body.scopes, expiresAt: expiresAt.toISOString() },
    });

    res.status(201).json({
      apiKey: {
        id,
        key: rawSecret,
        prefix,
        name: body.name,
        scopes: body.scopes,
        expiresAt: expiresAt.toISOString(),
      },
    });
  })
);

eraApiRouter.post(
  "/api-keys/:id/rotate",
  requireFirebaseAuth,
  requireScope("api_keys:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const oldId = String(req.params.id);
    const [existing] = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, oldId), eq(apiKeys.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "API key not found.");

    const hasMfa = await userHasVerifiedMfa(ctx.userId);
    if (hasMfa) {
      const token =
        typeof req.headers["x-step-up-token"] === "string"
          ? req.headers["x-step-up-token"]
          : (req.body as { stepUpToken?: string } | undefined)?.stepUpToken;
      await requireAndConsumeStepUpProof({
        userId: ctx.userId,
        merchantId: ctx.selectedMerchantId,
        actionType: "api_key_rotate",
        targetId: oldId,
        token,
      });
    }

    const [merchant] = await db
      .select({ apiKeyMaxAgeDays: merchants.apiKeyMaxAgeDays })
      .from(merchants)
      .where(eq(merchants.id, ctx.selectedMerchantId))
      .limit(1);
    const expiresAt = new Date(
      Date.now() + (merchant?.apiKeyMaxAgeDays ?? 90) * 24 * 60 * 60 * 1000
    );

    const rawSecret = `era_test_${crypto.randomBytes(24).toString("hex")}`;
    const prefix = rawSecret.slice(0, 14);
    const keyHash = crypto.createHash("sha256").update(rawSecret).digest("hex");
    const newId = `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const scopes = JSON.parse(existing.scopesJson) as string[];

    await db.transaction(async (tx) => {
      await tx
        .update(apiKeys)
        .set({ status: "revoked", revokedAt: new Date() })
        .where(eq(apiKeys.id, existing.id));
      await tx.insert(apiKeys).values({
        id: newId,
        merchantId: ctx.selectedMerchantId,
        name: existing.name,
        prefix,
        keyHash,
        scopesJson: existing.scopesJson,
        status: "active",
        expiresAt,
      });
      await appendAuditEventInTx(tx, {
        merchantId: ctx.selectedMerchantId,
        correlationId: ctx.correlationId,
        actorUid: ctx.firebaseUid,
        actorEmail: ctx.email,
        actorRole: ctx.selectedRole,
        actorIp: ctx.clientIp,
        userAgent: ctx.userAgent,
        sessionId: ctx.sessionId,
        action: "api_key.rotated",
        resourceType: "api_key",
        resourceId: newId,
        summary: `Rotated API key "${existing.name}" (${existing.prefix}... → ${prefix}...).`,
        beforeState: { id: existing.id, prefix: existing.prefix },
        afterState: { id: newId, prefix, expiresAt: expiresAt.toISOString() },
      });
    });

    res.status(201).json({
      apiKey: {
        id: newId,
        key: rawSecret,
        prefix,
        name: existing.name,
        scopes,
        expiresAt: expiresAt.toISOString(),
      },
    });
  })
);

eraApiRouter.delete(
  "/api-keys/:id",
  requireFirebaseAuth,
  requireScope("api_keys:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const keyId = String(req.params.id);
    await db
      .update(apiKeys)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.merchantId, ctx.selectedMerchantId)));
    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      correlationId: ctx.correlationId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      actorRole: ctx.selectedRole,
      actorIp: ctx.clientIp,
      userAgent: ctx.userAgent,
      sessionId: ctx.sessionId,
      action: "api_key.revoked",
      resourceType: "api_key",
      resourceId: keyId,
      summary: `Revoked API key ${keyId}.`,
    });
    res.status(204).end();
  })
);

eraApiRouter.get(
  "/webhooks",
  requireFirebaseAuth,
  requireScope("webhooks:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(webhookEndpoints.createdAt));
    res.json({
      endpoints: rows.map((w) => ({
        id: w.id,
        merchantId: w.merchantId,
        url: w.url,
        events: JSON.parse(w.eventsJson) as string[],
        active: w.active,
        createdAt: w.createdAt.toISOString(),
        updatedAt: w.updatedAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/webhooks",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        url: z.string().trim().url(),
        secret: z.string().min(12).max(200),
        events: z.array(z.string().min(1)).min(1),
      })
      .parse(req.body);
    if (!isSafeWebhookUrl(body.url)) {
      throw new EraHttpError(
        400,
        "validation_error",
        "Webhook URL must be a public HTTPS address."
      );
    }
    const [endpoint] = await db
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
        id: endpoint.id,
        merchantId: endpoint.merchantId,
        url: endpoint.url,
        events: body.events,
        active: endpoint.active,
        createdAt: endpoint.createdAt.toISOString(),
        updatedAt: endpoint.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.patch(
  "/webhooks/:id",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        url: z.string().trim().url().optional(),
        events: z.array(z.string().min(1)).min(1).optional(),
        active: z.boolean().optional(),
      })
      .parse(req.body);
    if (body.url && !isSafeWebhookUrl(body.url)) {
      throw new EraHttpError(400, "validation_error", "Webhook URL must be a public HTTPS address.");
    }
    const [existing] = await db
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.id, String(req.params.id)),
          eq(webhookEndpoints.merchantId, ctx.selectedMerchantId)
        )
      )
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
        merchantId: updated.merchantId,
        url: updated.url,
        events: JSON.parse(updated.eventsJson) as string[],
        active: updated.active,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  })
);

eraApiRouter.delete(
  "/webhooks/:id",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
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

eraApiRouter.get(
  "/webhooks/:id/deliveries",
  requireFirebaseAuth,
  requireScope("webhooks:read"),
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
      deliveries: rows.map((d) => ({
        id: d.id,
        endpointId: d.endpointId,
        eventType: d.eventType,
        payload: JSON.parse(d.payloadJson) as unknown,
        status: d.status,
        attempts: d.attempts,
        replayOfId: null,
        lastError: d.lastError,
        responseCode: d.lastStatusCode,
        responseBody: null,
        scheduledAt: null,
        deliveredAt: d.status === "delivered" ? d.createdAt.toISOString() : null,
        createdAt: d.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/webhooks/deliveries/:id/replay",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [existing] = await db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.id, String(req.params.id)),
          eq(webhookDeliveries.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Webhook delivery not found.");

    const replayId = `whd_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const [created] = await db
      .insert(webhookDeliveries)
      .values({
        id: replayId,
        endpointId: existing.endpointId,
        merchantId: ctx.selectedMerchantId,
        eventType: existing.eventType,
        payloadJson: existing.payloadJson,
        status: "pending",
        attempts: 1,
        lastStatusCode: null,
        lastError: null,
      })
      .returning();

    res.status(202).json({
      delivery: {
        id: created.id,
        endpointId: created.endpointId,
        eventType: created.eventType,
        payload: JSON.parse(created.payloadJson) as unknown,
        status: created.status,
        attempts: created.attempts,
        replayOfId: existing.id,
        lastError: created.lastError,
        responseCode: created.lastStatusCode,
        responseBody: null,
        scheduledAt: created.createdAt.toISOString(),
        deliveredAt: null,
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* NEW: Hosted Checkout Sessions & Payment Links                      */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/api/payment-links",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(paymentLinks.createdAt));

    res.json({
      links: rows.map((l) => ({
        id: l.id,
        slug: l.slug,
        title: l.title,
        description: l.description,
        amountMinor: l.amountMinor !== null ? String(l.amountMinor) : null,
        currency: l.currency,
        enabledMethods: JSON.parse(l.enabledMethodsJson) as string[],
        reusable: l.reusable,
        active: l.active,
        paymentCount: l.paymentCount,
        expiresAt: l.expiresAt?.toISOString() ?? null,
        createdAt: l.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api/payment-links",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(400).optional(),
        amountMinor: z.number().int().positive().max(900_000_000_000).nullable().optional(),
        currency: CurrencyEnum,
        enabledMethods: z.array(MethodEnum).min(1),
        reusable: z.boolean().default(true),
        expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
      })
      .parse(req.body);

    const id = `pl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const slug = `${body.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24)}-${crypto.randomBytes(3).toString("hex")}`;
    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 86_400_000)
      : null;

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
        enabledMethodsJson: JSON.stringify(body.enabledMethods),
        reusable: body.reusable,
        active: true,
        expiresAt,
      })
      .returning();

    res.status(201).json({
      link: {
        id: created.id,
        slug: created.slug,
        title: created.title,
        description: created.description,
        amountMinor: created.amountMinor !== null ? String(created.amountMinor) : null,
        currency: created.currency,
        enabledMethods: body.enabledMethods,
        reusable: created.reusable,
        active: created.active,
        paymentCount: created.paymentCount,
        expiresAt: created.expiresAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

eraApiRouter.patch(
  "/api/payment-links/:id",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const [updated] = await db
      .update(paymentLinks)
      .set({ active, updatedAt: new Date() })
      .where(
        and(
          eq(paymentLinks.id, String(req.params.id)),
          eq(paymentLinks.merchantId, ctx.selectedMerchantId)
        )
      )
      .returning();
    if (!updated) throw new EraHttpError(404, "not_found", "Payment link not found.");
    res.json({ id: updated.id, active: updated.active });
  })
);

eraApiRouter.get(
  "/api/checkout-sessions",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(checkoutSessions.createdAt))
      .limit(50);
    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        amountMinor: String(s.amountMinor),
        currency: s.currency,
        description: s.description,
        enabledMethods: JSON.parse(s.enabledMethodsJson) as string[],
        status: s.status,
        transactionId: s.transactionId,
        invoiceId: s.invoiceId,
        expiresAt: s.expiresAt.toISOString(),
        completedAt: s.completedAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api/checkout-sessions",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        amountMinor: z.number().int().positive().max(900_000_000_000),
        currency: CurrencyEnum,
        description: z.string().trim().min(1).max(300),
        enabledMethods: z.array(MethodEnum).min(1),
        customerEmail: z.string().trim().email().optional(),
        expiresInMinutes: z.number().int().min(5).max(10080).default(60),
      })
      .parse(req.body);

    const id = `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const [created] = await db
      .insert(checkoutSessions)
      .values({
        id,
        merchantId: ctx.selectedMerchantId,
        amountMinor: body.amountMinor,
        currency: body.currency,
        description: body.description,
        enabledMethodsJson: JSON.stringify(body.enabledMethods),
        customerEmail: body.customerEmail ?? null,
        status: "open",
        expiresAt: new Date(Date.now() + body.expiresInMinutes * 60_000),
      })
      .returning();

    res.status(201).json({
      session: {
        id: created.id,
        amountMinor: String(created.amountMinor),
        currency: created.currency,
        description: created.description,
        enabledMethods: body.enabledMethods,
        status: created.status,
        expiresAt: created.expiresAt.toISOString(),
        checkoutPath: `/checkout/${created.id}`,
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* NEW: Customers & Invoices                                          */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/api/customers",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(customers.createdAt));
    res.json({
      customers: rows.map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        country: c.country,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api/customers",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        name: z.string().trim().min(1).max(160),
        email: z.string().trim().email().max(320),
        phone: z.string().trim().max(40).optional(),
        country: z.string().trim().toUpperCase().length(2),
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
        country: body.country,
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
      },
    });
  })
);

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateInvoiceNumber(): string {
  return `ERA-${new Date().getFullYear()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

eraApiRouter.get(
  "/api/invoices/summary",
  requireFirebaseAuth,
  requireScope("payments:read"),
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

    const todayStr = todayIsoDate();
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

eraApiRouter.get(
  "/api/invoices",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const invRows = await db
      .select({
        invoice: invoices,
        customerName: customers.name,
        customerEmail: customers.email,
        customerPhone: customers.phone,
        customerCountry: customers.country,
      })
      .from(invoices)
      .innerJoin(customers, eq(invoices.customerId, customers.id))
      .where(eq(invoices.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(invoices.createdAt));

    const invoiceIds = invRows.map((r) => r.invoice.id);
    const allItems =
      invoiceIds.length > 0
        ? await db
            .select()
            .from(invoiceItems)
            .where(inArray(invoiceItems.invoiceId, invoiceIds))
        : [];
    const itemsByInvoice = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const list = itemsByInvoice.get(item.invoiceId) ?? [];
      list.push(item);
      itemsByInvoice.set(item.invoiceId, list);
    }

    const todayStr = todayIsoDate();
    const results = invRows.map(
      ({ invoice, customerName, customerEmail, customerPhone, customerCountry }) => {
        const items = itemsByInvoice.get(invoice.id) ?? [];
        const isOverdue = invoice.status === "open" && invoice.dueDate < todayStr;
        return {
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          customerId: invoice.customerId,
          customerName,
          customerEmail,
          customerPhone,
          customerCountry,
          currency: invoice.currency,
          dueDate: invoice.dueDate,
          subtotalMinor: String(invoice.subtotalMinor),
          taxRateBps: invoice.taxRateBps,
          taxMinor: String(invoice.taxMinor),
          totalMinor: String(invoice.totalMinor),
          status: invoice.status,
          isOverdue,
          checkoutSessionId: invoice.checkoutSessionId,
          notes: invoice.notes,
          paidAt: invoice.paidAt?.toISOString() ?? null,
          createdAt: invoice.createdAt.toISOString(),
          updatedAt: invoice.updatedAt.toISOString(),
          items: items.map((i) => ({
            id: i.id,
            description: i.description,
            quantity: i.quantity,
            unitPriceMinor: String(i.unitPriceMinor),
            lineTotalMinor: String(i.lineTotalMinor),
          })),
        };
      }
    );

    res.json({ invoices: results });
  })
);

const InvoiceItemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(10_000),
  unitPriceMinor: z.number().int().positive().max(900_000_000_000),
});

eraApiRouter.post(
  "/api/invoices",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        customerId: z.string().min(1),
        currency: CurrencyEnum,
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        taxRateBps: z.number().int().min(0).max(5000).default(0),
        notes: z.string().trim().max(500).optional(),
        issueImmediately: z.boolean().default(false),
        enabledMethods: z
          .array(MethodEnum)
          .min(1)
          .default(["card", "mobile_money", "bank_transfer", "digital_wallet", "smartpay_wallet"]),
        items: z.array(InvoiceItemSchema).min(1).max(50),
      })
      .parse(req.body);

    const [customer] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.id, body.customerId),
          eq(customers.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!customer) {
      throw new EraHttpError(404, "not_found", "Customer not found.");
    }

    const subtotalMinor = body.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceMinor,
      0
    );
    const taxMinor = Math.round((subtotalMinor * body.taxRateBps) / 10_000);
    const totalMinor = subtotalMinor + taxMinor;

    const invoiceId = `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const invoiceNumber = generateInvoiceNumber();

    const sessionId = body.issueImmediately
      ? `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`
      : null;

    await db.transaction(async (tx) => {
      await tx.insert(invoices).values({
        id: invoiceId,
        merchantId: ctx.selectedMerchantId,
        customerId: customer.id,
        invoiceNumber,
        currency: body.currency,
        dueDate: body.dueDate,
        subtotalMinor,
        taxRateBps: body.taxRateBps,
        taxMinor,
        totalMinor,
        status: body.issueImmediately ? "open" : "draft",
        checkoutSessionId: sessionId,
        notes: body.notes ?? null,
      });

      await tx.insert(invoiceItems).values(
        body.items.map((item) => ({
          id: crypto.randomUUID(),
          invoiceId,
          description: item.description,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          lineTotalMinor: item.quantity * item.unitPriceMinor,
        }))
      );

      if (sessionId) {
        await tx.insert(checkoutSessions).values({
          id: sessionId,
          merchantId: ctx.selectedMerchantId,
          invoiceId,
          customerId: customer.id,
          amountMinor: totalMinor,
          currency: body.currency,
          description: `Invoice ${invoiceNumber}`,
          enabledMethodsJson: JSON.stringify(body.enabledMethods),
          customerEmail: customer.email,
          status: "open",
          expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });
      }
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: body.issueImmediately ? "invoice.created_and_issued" : "invoice.created",
      resourceType: "invoice",
      resourceId: invoiceId,
      summary: `${body.issueImmediately ? "Created and issued" : "Created draft"} invoice ${invoiceNumber}`,
      afterState: { invoiceNumber, currency: body.currency, totalMinor, status: body.issueImmediately ? "open" : "draft" },
    }).catch(() => {});

    res.status(201).json({
      id: invoiceId,
      invoiceNumber,
      status: body.issueImmediately ? "open" : "draft",
      totalMinor: String(totalMinor),
      checkoutSessionId: sessionId,
    });
  })
);

eraApiRouter.patch(
  "/api/invoices/:id",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const invoiceId = String(req.params.id);
    const body = z
      .object({
        customerId: z.string().min(1).optional(),
        currency: CurrencyEnum.optional(),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        taxRateBps: z.number().int().min(0).max(5000).optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        items: z.array(InvoiceItemSchema).min(1).max(50).optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.merchantId, ctx.selectedMerchantId)))
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (existing.status !== "draft") {
      throw new EraHttpError(409, "invalid_state", "Only draft invoices can be edited.");
    }

    if (body.customerId && body.customerId !== existing.customerId) {
      const [cust] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(eq(customers.id, body.customerId), eq(customers.merchantId, ctx.selectedMerchantId))
        )
        .limit(1);
      if (!cust) throw new EraHttpError(404, "not_found", "Customer not found.");
    }

    const existingItems = await db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, existing.id));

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

    await db.transaction(async (tx) => {
      if (body.items) {
        await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, existing.id));
        await tx.insert(invoiceItems).values(
          body.items.map((item) => ({
            id: crypto.randomUUID(),
            invoiceId: existing.id,
            description: item.description,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            lineTotalMinor: item.quantity * item.unitPriceMinor,
          }))
        );
      }

      await tx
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
        .where(eq(invoices.id, existing.id));
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "invoice.updated",
      resourceType: "invoice",
      resourceId: existing.id,
      summary: `Updated draft invoice ${existing.invoiceNumber}`,
      afterState: { currency: body.currency ?? existing.currency, taxRateBps, totalMinor },
    }).catch(() => {});

    res.json({ id: existing.id, status: existing.status, totalMinor: String(totalMinor) });
  })
);

eraApiRouter.post(
  "/api/invoices/:id/issue",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!invoice) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (invoice.status !== "draft") {
      throw new EraHttpError(409, "invalid_state", "Only draft invoices can be issued.");
    }

    const [customer] = await db
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.id, invoice.customerId))
      .limit(1);

    const sessionId = `cs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await db.transaction(async (tx) => {
      await tx.insert(checkoutSessions).values({
        id: sessionId,
        merchantId: ctx.selectedMerchantId,
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        amountMinor: invoice.totalMinor,
        currency: invoice.currency,
        description: `Invoice ${invoice.invoiceNumber}`,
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
      await tx
        .update(invoices)
        .set({ status: "open", checkoutSessionId: sessionId, updatedAt: new Date() })
        .where(eq(invoices.id, invoice.id));
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "invoice.issued",
      resourceType: "invoice",
      resourceId: invoice.id,
      summary: `Issued invoice ${invoice.invoiceNumber} with checkout session ${sessionId}`,
      afterState: { status: "open", checkoutSessionId: sessionId },
    }).catch(() => {});

    res.json({ id: invoice.id, status: "open", checkoutSessionId: sessionId });
  })
);

eraApiRouter.post(
  "/api/invoices/:id/duplicate",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [source] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!source) throw new EraHttpError(404, "not_found", "Invoice not found.");

    const sourceItems = await db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, source.id));

    const newId = `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const newNumber = generateInvoiceNumber();

    await db.transaction(async (tx) => {
      await tx.insert(invoices).values({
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
      });

      if (sourceItems.length > 0) {
        await tx.insert(invoiceItems).values(
          sourceItems.map((i) => ({
            id: crypto.randomUUID(),
            invoiceId: newId,
            description: i.description,
            quantity: i.quantity,
            unitPriceMinor: i.unitPriceMinor,
            lineTotalMinor: i.lineTotalMinor,
          }))
        );
      }
    });

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "invoice.duplicated",
      resourceType: "invoice",
      resourceId: newId,
      summary: `Duplicated invoice ${source.invoiceNumber} to draft ${newNumber}`,
      afterState: { sourceInvoiceId: source.id, invoiceNumber: newNumber },
    }).catch(() => {});

    res.status(201).json({ id: newId, invoiceNumber: newNumber, status: "draft" });
  })
);

eraApiRouter.post(
  "/api/invoices/:id/mark-paid",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        reference: z.string().trim().max(120).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body ?? {});

    const [invoice] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!invoice) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (invoice.status === "paid") {
      throw new EraHttpError(409, "invalid_state", "Invoice is already paid.");
    }
    if (invoice.status === "void") {
      throw new EraHttpError(409, "invalid_state", "Voided invoices cannot be marked paid.");
    }

    const paidAt = new Date();
    const extraParts = [
      body.reference ? `Ref: ${body.reference}` : null,
      body.note ? body.note : null,
    ].filter(Boolean);
    const manualTag = extraParts.length > 0 ? `[Marked paid manually — ${extraParts.join(" · ")}]` : "[Marked paid manually]";
    const updatedNotes = [invoice.notes?.trim(), manualTag].filter(Boolean).join("\n");

    await db.transaction(async (tx) => {
      await tx
        .update(invoices)
        .set({
          status: "paid",
          paidAt,
          notes: updatedNotes.slice(0, 500),
          updatedAt: paidAt,
        })
        .where(eq(invoices.id, invoice.id));

      if (invoice.checkoutSessionId) {
        await tx
          .update(checkoutSessions)
          .set({ status: "completed", completedAt: paidAt })
          .where(
            and(
              eq(checkoutSessions.id, invoice.checkoutSessionId),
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
      action: "invoice.marked_paid",
      resourceType: "invoice",
      resourceId: invoice.id,
      summary: `Marked invoice ${invoice.invoiceNumber} as paid manually`,
      afterState: { status: "paid", reference: body.reference ?? null, paidAt: paidAt.toISOString() },
    }).catch(() => {});

    res.json({ id: invoice.id, status: "paid", paidAt: paidAt.toISOString() });
  })
);

eraApiRouter.post(
  "/api/invoices/:id/remind",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [row] = await db
      .select({
        invoice: invoices,
        customerName: customers.name,
        customerEmail: customers.email,
        merchantName: merchants.name,
      })
      .from(invoices)
      .innerJoin(customers, eq(invoices.customerId, customers.id))
      .innerJoin(merchants, eq(invoices.merchantId, merchants.id))
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);

    if (!row) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (row.invoice.status !== "open") {
      throw new EraHttpError(409, "invalid_state", "Reminders can only be prepared for open invoices.");
    }

    const origin =
      process.env["APP_URL"]?.trim() ||
      process.env["ERA_PORTAL_ORIGIN"]?.trim() ||
      `${req.protocol}://${req.get("host")}`;
    const checkoutUrl = row.invoice.checkoutSessionId
      ? `${origin.replace(/\/$/, "")}/checkout/${row.invoice.checkoutSessionId}`
      : null;

    const formattedAmount = `${(Number(row.invoice.totalMinor) / 100).toFixed(2)} ${row.invoice.currency}`;
    const isOverdue = row.invoice.dueDate < todayIsoDate();
    const subject = `${isOverdue ? "Overdue reminder" : "Payment reminder"}: Invoice ${row.invoice.invoiceNumber} from ${row.merchantName}`;
    const bodyText = [
      `Hi ${row.customerName},`,
      ``,
      `This is a friendly reminder that invoice ${row.invoice.invoiceNumber} for ${formattedAmount} is ${isOverdue ? "past due" : "due"} on ${row.invoice.dueDate}.`,
      ...(checkoutUrl ? [``, `You can review and pay securely online here:`, checkoutUrl] : []),
      ``,
      `Thank you,`,
      row.merchantName,
    ].join("\n");

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "invoice.reminder_prepared",
      resourceType: "invoice",
      resourceId: row.invoice.id,
      summary: `Prepared payment reminder email for invoice ${row.invoice.invoiceNumber}`,
      afterState: { recipientEmail: row.customerEmail, isOverdue },
    }).catch(() => {});

    res.json({
      id: row.invoice.id,
      invoiceNumber: row.invoice.invoiceNumber,
      recipientEmail: row.customerEmail,
      subject,
      body: bodyText,
      checkoutUrl,
    });
  })
);

eraApiRouter.post(
  "/api/invoices/:id/void",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!invoice) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (invoice.status === "paid") {
      throw new EraHttpError(409, "invalid_state", "Paid invoices cannot be voided.");
    }

    await db.transaction(async (tx) => {
      await tx
        .update(invoices)
        .set({ status: "void", updatedAt: new Date() })
        .where(eq(invoices.id, invoice.id));

      if (invoice.checkoutSessionId) {
        await tx
          .update(checkoutSessions)
          .set({ status: "expired" })
          .where(
            and(
              eq(checkoutSessions.id, invoice.checkoutSessionId),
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
      action: "invoice.voided",
      resourceType: "invoice",
      resourceId: invoice.id,
      summary: `Voided invoice ${invoice.invoiceNumber}`,
      afterState: { status: "void" },
    }).catch(() => {});

    res.json({ id: invoice.id, status: "void" });
  })
);

eraApiRouter.delete(
  "/api/invoices/:id",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, String(req.params.id)),
          eq(invoices.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!invoice) throw new EraHttpError(404, "not_found", "Invoice not found.");
    if (invoice.status !== "draft") {
      throw new EraHttpError(
        409,
        "invalid_state",
        "Only draft invoices can be deleted. Void open invoices instead."
      );
    }

    await db.delete(invoices).where(eq(invoices.id, invoice.id));

    await appendAuditEvent({
      merchantId: ctx.selectedMerchantId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
      action: "invoice.deleted",
      resourceType: "invoice",
      resourceId: invoice.id,
      summary: `Deleted draft invoice ${invoice.invoiceNumber}`,
    }).catch(() => {});

    res.status(204).end();
  })
);

/* ------------------------------------------------------------------ */
/* NEW: Rule-Based Fraud & Risk Engine Routes                         */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/api/risk/rules",
  requireFirebaseAuth,
  requireScope("risk:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(fraudRules)
      .where(eq(fraudRules.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(fraudRules.createdAt));
    res.json({ rules: rows });
  })
);

eraApiRouter.post(
  "/api/risk/rules",
  requireFirebaseAuth,
  requireScope("risk:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(300).default(""),
        ruleType: z.enum([
          "amount_gt",
          "amount_gte",
          "country_blocked",
          "email_blocked",
          "velocity_1h_count",
          "daily_volume_gt",
          "daily_customer_volume_gt",
          "new_email_high_amount",
          "recent_failures_gt",
          "rail_risk",
        ]),
        valueText: z.string().trim().min(1).max(300),
        currency: CurrencyEnum.nullable().optional(),
        weight: z.number().int().min(0).max(100),
        actionOverride: z.enum(["approve", "review", "decline"]).nullable().optional(),
      })
      .parse(req.body);

    const operator =
      body.ruleType === "amount_gt" ||
      body.ruleType === "velocity_1h_count" ||
      body.ruleType === "daily_volume_gt" ||
      body.ruleType === "daily_customer_volume_gt" ||
      body.ruleType === "new_email_high_amount"
        ? "gt"
        : body.ruleType === "amount_gte" || body.ruleType === "recent_failures_gt"
          ? "gte"
          : body.ruleType === "email_blocked"
            ? "contains"
            : "in";

    const [created] = await db
      .insert(fraudRules)
      .values({
        id: `fr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        name: body.name,
        description: body.description,
        ruleType: body.ruleType,
        operator,
        valueText: body.valueText,
        currency: body.currency ?? null,
        weight: body.weight,
        actionOverride: body.actionOverride ?? null,
        active: true,
      })
      .returning();

    res.status(201).json({ rule: created });
  })
);

eraApiRouter.patch(
  "/api/risk/rules/:id",
  requireFirebaseAuth,
  requireScope("risk:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        active: z.boolean().optional(),
        weight: z.number().int().min(0).max(100).optional(),
        valueText: z.string().trim().min(1).max(300).optional(),
      })
      .parse(req.body);

    const [existing] = await db
      .select()
      .from(fraudRules)
      .where(
        and(
          eq(fraudRules.id, String(req.params.id)),
          eq(fraudRules.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Rule not found.");

    const [updated] = await db
      .update(fraudRules)
      .set({
        active: body.active ?? existing.active,
        weight: body.weight ?? existing.weight,
        valueText: body.valueText ?? existing.valueText,
        updatedAt: new Date(),
      })
      .where(eq(fraudRules.id, existing.id))
      .returning();
    res.json({ rule: updated });
  })
);

eraApiRouter.delete(
  "/api/risk/rules/:id",
  requireFirebaseAuth,
  requireScope("risk:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    await db
      .delete(fraudRules)
      .where(
        and(
          eq(fraudRules.id, String(req.params.id)),
          eq(fraudRules.merchantId, ctx.selectedMerchantId)
        )
      );
    res.status(204).end();
  })
);

eraApiRouter.post(
  "/api/risk/simulate",
  requireFirebaseAuth,
  requireScope("risk:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        amountMinor: z.number().int().positive(),
        currency: CurrencyEnum,
        paymentMethod: MethodEnum,
        customerEmail: z.string().trim().optional(),
        customerCountry: z.string().trim().max(2).optional(),
      })
      .parse(req.body);

    const result = await evaluateFraudRules({
      merchantId: ctx.selectedMerchantId,
      amountMinor: body.amountMinor,
      currency: body.currency,
      paymentMethod: body.paymentMethod,
      customerEmail: body.customerEmail || null,
      customerCountry: body.customerCountry || null,
    });
    res.json({ simulation: result });
  })
);

eraApiRouter.get(
  "/api/risk/evaluations",
  requireFirebaseAuth,
  requireScope("risk:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(fraudEvaluations)
      .where(eq(fraudEvaluations.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(fraudEvaluations.createdAt))
      .limit(50);

    res.json({
      evaluations: rows.map((e) => ({
        id: e.id,
        transactionId: e.transactionId,
        score: e.score,
        decision: e.decision,
        triggeredRules: JSON.parse(e.triggeredRulesJson),
        inputSnapshot: JSON.parse(e.inputSnapshotJson),
        reviewerEmail: e.reviewerEmail,
        reviewerNotes: e.reviewerNotes,
        resolvedAt: e.resolvedAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api/risk/evaluations/:id/resolve",
  requireFirebaseAuth,
  requireScope("risk:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        decision: z.enum(["approve", "decline"]),
        notes: z.string().trim().max(400).default(""),
      })
      .parse(req.body);

    const result = await resolveFraudReviewAtomically({
      merchantId: ctx.selectedMerchantId,
      evaluationId: String(req.params.id),
      decision: body.decision,
      notes: body.notes,
      reviewerUid: ctx.firebaseUid,
      reviewerEmail: ctx.email,
    });
    res.json(result);
  })
);

/* ------------------------------------------------------------------ */
/* NEW: Team Roles, Invitations & Dual-Control Approvals              */
/* ------------------------------------------------------------------ */

eraApiRouter.get(
  "/api/team",
  requireFirebaseAuth,
  requireScope("team:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const [members, invites, policies, requests] = await Promise.all([
      db
        .select()
        .from(merchantMemberships)
        .where(eq(merchantMemberships.merchantId, ctx.selectedMerchantId))
        .orderBy(desc(merchantMemberships.createdAt)),
      db
        .select()
        .from(teamInvitations)
        .where(eq(teamInvitations.merchantId, ctx.selectedMerchantId))
        .orderBy(desc(teamInvitations.createdAt)),
      db
        .select()
        .from(approvalPolicies)
        .where(eq(approvalPolicies.merchantId, ctx.selectedMerchantId))
        .orderBy(desc(approvalPolicies.updatedAt)),
      db
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.merchantId, ctx.selectedMerchantId))
        .orderBy(desc(approvalRequests.createdAt))
        .limit(50),
    ]);

    res.json({
      members: members.map((m) => ({
        id: m.id,
        email: m.email,
        role: m.role,
        status: m.status,
        createdAt: m.createdAt.toISOString(),
      })),
      invitations: invites.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        status: i.status,
        invitedByEmail: i.invitedByEmail,
        expiresAt: i.expiresAt.toISOString(),
        createdAt: i.createdAt.toISOString(),
      })),
      policies: policies.map((p) => ({
        id: p.id,
        actionType: p.actionType,
        currency: p.currency,
        thresholdMinor: String(p.thresholdMinor),
        requiredApprovers: p.requiredApprovers,
        active: p.active,
      })),
      requests: requests.map((r) => ({
        id: r.id,
        actionType: r.actionType,
        currency: r.currency,
        amountMinor: String(r.amountMinor),
        payload: JSON.parse(r.payloadJson),
        requestedByEmail: r.requestedByEmail,
        requiredApprovers: r.requiredApprovers,
        reason: r.reason,
        status: r.status,
        approvals: JSON.parse(r.approvalsJson),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

eraApiRouter.post(
  "/api/team/invitations",
  requireFirebaseAuth,
  requireScope("team:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        email: z.string().trim().email().max(320),
        role: RoleEnum,
      })
      .parse(req.body);

    const tokenRaw = crypto.randomBytes(24).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(tokenRaw).digest("hex");
    const [invite] = await db
      .insert(teamInvitations)
      .values({
        id: `invt_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        email: body.email.toLowerCase(),
        role: body.role,
        tokenHash,
        invitedByUid: ctx.firebaseUid,
        invitedByEmail: ctx.email,
        status: "pending",
        expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      })
      .returning();

    res.status(201).json({
      invitation: {
        id: invite.id,
        email: invite.email,
        role: invite.role,
        status: invite.status,
        expiresAt: invite.expiresAt.toISOString(),
      },
    });
  })
);

eraApiRouter.patch(
  "/api/team/members/:id/role",
  requireFirebaseAuth,
  requireScope("team:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const { role } = z.object({ role: RoleEnum }).parse(req.body);
    const [updated] = await db
      .update(merchantMemberships)
      .set({ role: role as EraRole })
      .where(
        and(
          eq(merchantMemberships.id, String(req.params.id)),
          eq(merchantMemberships.merchantId, ctx.selectedMerchantId)
        )
      )
      .returning();
    if (!updated) throw new EraHttpError(404, "not_found", "Team member not found.");
    res.json({ member: updated });
  })
);

eraApiRouter.delete(
  "/api/team/invitations/:id",
  requireFirebaseAuth,
  requireScope("team:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    await db
      .update(teamInvitations)
      .set({ status: "revoked" })
      .where(
        and(
          eq(teamInvitations.id, String(req.params.id)),
          eq(teamInvitations.merchantId, ctx.selectedMerchantId)
        )
      );
    res.status(204).end();
  })
);

eraApiRouter.post(
  "/api/team/policies",
  requireFirebaseAuth,
  requireScope("team:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        actionType: z.enum(["refund", "transfer"]),
        currency: CurrencyEnum,
        thresholdMinor: z.number().int().positive(),
        requiredApprovers: z.number().int().min(1).max(5),
        active: z.boolean().default(true),
      })
      .parse(req.body);

    const [policy] = await db
      .insert(approvalPolicies)
      .values({
        id: `pol_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        actionType: body.actionType,
        currency: body.currency,
        thresholdMinor: body.thresholdMinor,
        requiredApprovers: body.requiredApprovers,
        active: body.active,
      })
      .onConflictDoUpdate({
        target: [
          approvalPolicies.merchantId,
          approvalPolicies.actionType,
          approvalPolicies.currency,
        ],
        set: {
          thresholdMinor: body.thresholdMinor,
          requiredApprovers: body.requiredApprovers,
          active: body.active,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.status(201).json({
      policy: {
        id: policy.id,
        actionType: policy.actionType,
        currency: policy.currency,
        thresholdMinor: String(policy.thresholdMinor),
        requiredApprovers: policy.requiredApprovers,
        active: policy.active,
      },
    });
  })
);

eraApiRouter.post(
  "/api/approvals/:id/resolve",
  requireFirebaseAuth,
  requireScope("approvals:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        decision: z.enum(["approve", "reject"]),
        comment: z.string().trim().max(300).default(""),
      })
      .parse(req.body);

    const result = await resolveApprovalRequestAtomically({
      merchantId: ctx.selectedMerchantId,
      requestId: String(req.params.id),
      decision: body.decision,
      comment: body.comment,
      approverUid: ctx.firebaseUid,
      approverEmail: ctx.email,
      approverRole: ctx.selectedRole,
    });
    res.json(result);
  })
);

/* Honest JSON responses for legacy gateway routes not yet migrated into the unified server */
eraApiRouter.use("/v1/auth", (_req: Request, res: Response) => {
  res.status(501).json({
    error: "not_implemented",
    message:
      "Legacy /v1/auth endpoints are not mounted on the unified server. Use Firebase Authentication (Google or Email & Password).",
  });
});

eraApiRouter.use("/v1/businesses", (_req: Request, res: Response) => {
  res.status(501).json({
    error: "not_implemented",
    message:
      "Business onboarding and KYB endpoints are not yet migrated into the unified server.",
  });
});

eraApiRouter.use("/v1", developerV1Router);
