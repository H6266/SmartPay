import crypto from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { Router, type NextFunction, type Response } from "express";
import { z, ZodError } from "zod";
import { db, isDatabaseUnavailableError } from "../db/index.ts";
import {
  fraudRules,
  identityDocuments,
  outboxEvents,
  reconciliationRecords,
  watchlistHashes,
  webhookDeliveries,
  webhookEndpoints,
} from "../db/schema.ts";
import { EraHttpError } from "../lib/atomic-ledger.ts";
import { appendAuditEvent } from "../lib/audit-chain.ts";
import {
  computeBlindHash,
  normalizeDocumentNumber,
} from "../lib/crypto-vault.ts";
import {
  buildSignedAuditAnchor,
  getOperationsOverview,
  runInternalLedgerReconciliation,
} from "../lib/integrity-engine.ts";
import { requireFirebaseAuth, requireScope, type AuthRequest } from "../middleware/auth.ts";

export const operationsGapRouter: Router = Router();

function handleError(res: Response, err: unknown): void {
  if (err instanceof EraHttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: err.issues[0]?.message ?? "Request validation failed.",
    });
    return;
  }
  if (isDatabaseUnavailableError(err)) {
    res.status(503).json({
      error: "database_unavailable",
      message: "Database is unavailable. Check Cloud SQL connection.",
    });
    return;
  }
  console.error("Operations API error:", err);
  res.status(500).json({ error: "internal_error", message: "Operations request failed." });
}

function wrap(fn: (req: AuthRequest, res: Response) => Promise<void>) {
  return (req: AuthRequest, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => handleError(res, err));
  };
}

function auditMetaFromReq(req: AuthRequest) {
  const ctx = req.eraAuth!;
  return {
    merchantId: ctx.selectedMerchantId,
    correlationId: ctx.correlationId,
    actorUid: ctx.firebaseUid,
    actorEmail: ctx.email,
    actorRole: ctx.selectedRole,
    actorIp: ctx.clientIp,
    userAgent: ctx.userAgent,
    sessionId: ctx.sessionId,
  };
}

/* ------------------------------------------------------------------ */
/* 1. Readiness, Double-Entry Proof & Operations Overview             */
/* ------------------------------------------------------------------ */

operationsGapRouter.get(
  "/api/operations/overview",
  requireFirebaseAuth,
  requireScope("reconciliation:read"),
  wrap(async (req, res) => {
    const overview = await getOperationsOverview(req.eraAuth!.selectedMerchantId);
    res.json(overview);
  })
);

/* ------------------------------------------------------------------ */
/* 2. Automated Internal Ledger Reconciliation                        */
/* ------------------------------------------------------------------ */

operationsGapRouter.get(
  "/api/operations/reconciliation",
  requireFirebaseAuth,
  requireScope("reconciliation:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const statusFilter =
      typeof req.query.status === "string" &&
      ["matched", "mismatched", "pending_evidence", "resolved"].includes(req.query.status)
        ? req.query.status
        : null;

    const rows = await db
      .select()
      .from(reconciliationRecords)
      .where(
        and(
          eq(reconciliationRecords.merchantId, ctx.selectedMerchantId),
          ...(statusFilter ? [eq(reconciliationRecords.status, statusFilter)] : [])
        )
      )
      .orderBy(desc(reconciliationRecords.createdAt))
      .limit(100);

    res.json({
      records: rows.map((r) => ({
        id: r.id,
        transactionId: r.transactionId,
        expectedStatus: r.expectedStatus,
        actualStatus: r.actualStatus,
        expectedAmountMinor: String(r.expectedAmountMinor),
        actualAmountMinor: String(r.actualAmountMinor),
        expectedProviderRef: r.expectedProviderRef,
        actualProviderRef: r.actualProviderRef,
        status: r.status,
        evidenceSource: r.evidenceSource,
        evidenceReference: r.evidenceReference,
        currency: r.currency,
        actualCurrency: r.actualCurrency,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

operationsGapRouter.post(
  "/api/operations/reconcile/run",
  requireFirebaseAuth,
  requireScope("reconciliation:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(req.body ?? {});

    const summary = await runInternalLedgerReconciliation(
      ctx.selectedMerchantId,
      body.limit ?? 50
    );

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "operations.reconciliation_run",
      resourceType: "reconciliation_run",
      resourceId: summary.runId,
      summary: `Ran internal ledger reconciliation across ${summary.totalChecked} transaction(s): ${summary.matched} matched, ${summary.mismatched} mismatched.`,
      metadata: {
        matched: summary.matched,
        mismatched: summary.mismatched,
        skippedNoLedger: summary.skippedNoLedger,
      },
    });

    res.status(201).json(summary);
  })
);

/* ------------------------------------------------------------------ */
/* 3. Outbox Queue & Webhook Dead-Letter Replay                       */
/* ------------------------------------------------------------------ */

operationsGapRouter.get(
  "/api/operations/outbox",
  requireFirebaseAuth,
  requireScope("operations:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(outboxEvents.createdAt))
      .limit(100);

    res.json({
      events: rows.map((r) => ({
        id: r.id,
        topic: r.topic,
        status: r.status,
        attempts: r.attempts,
        payloadPreview: r.payloadJson.slice(0, 180),
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

operationsGapRouter.post(
  "/api/operations/outbox/:id/replay",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const eventId = String(req.params.id);
    const [existing] = await db
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.id, eventId),
          eq(outboxEvents.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Outbox event not found.");

    const [updated] = await db
      .update(outboxEvents)
      .set({ status: "pending", attempts: 0 })
      .where(eq(outboxEvents.id, existing.id))
      .returning();

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "operations.outbox_replayed",
      resourceType: "outbox_event",
      resourceId: existing.id,
      summary: `Re-queued outbox event ${existing.topic} for delivery.`,
    });

    res.json({
      event: {
        id: updated.id,
        topic: updated.topic,
        status: updated.status,
        attempts: updated.attempts,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  })
);

operationsGapRouter.get(
  "/api/operations/webhooks/dead-letters",
  requireFirebaseAuth,
  requireScope("webhooks:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select({
        id: webhookDeliveries.id,
        endpointId: webhookDeliveries.endpointId,
        eventType: webhookDeliveries.eventType,
        status: webhookDeliveries.status,
        attempts: webhookDeliveries.attempts,
        lastStatusCode: webhookDeliveries.lastStatusCode,
        lastError: webhookDeliveries.lastError,
        createdAt: webhookDeliveries.createdAt,
        endpointUrl: webhookEndpoints.url,
      })
      .from(webhookDeliveries)
      .leftJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
      .where(
        and(
          eq(webhookDeliveries.merchantId, ctx.selectedMerchantId),
          sql`${webhookDeliveries.status} IN ('failed', 'dead', 'pending')`
        )
      )
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(100);

    res.json({
      deliveries: rows.map((r) => ({
        id: r.id,
        endpointId: r.endpointId,
        endpointUrl: r.endpointUrl ?? "removed-endpoint",
        eventType: r.eventType,
        status: r.status,
        attempts: r.attempts,
        lastStatusCode: r.lastStatusCode,
        lastError: r.lastError,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

operationsGapRouter.post(
  "/api/operations/webhooks/:id/replay",
  requireFirebaseAuth,
  requireScope("webhooks:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const deliveryId = String(req.params.id);
    const [existing] = await db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.id, deliveryId),
          eq(webhookDeliveries.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!existing) throw new EraHttpError(404, "not_found", "Webhook delivery not found.");

    const [updated] = await db
      .update(webhookDeliveries)
      .set({
        status: "pending",
        attempts: existing.attempts + 1,
        lastError: null,
      })
      .where(eq(webhookDeliveries.id, existing.id))
      .returning();

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "operations.webhook_replayed",
      resourceType: "webhook_delivery",
      resourceId: existing.id,
      summary: `Re-queued webhook delivery (${existing.eventType}) for retry attempt #${updated.attempts}.`,
    });

    res.json({
      delivery: {
        id: updated.id,
        status: updated.status,
        attempts: updated.attempts,
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* 4. Compliance Screening & Watchlist Deletion                       */
/* ------------------------------------------------------------------ */

operationsGapRouter.delete(
  "/api/identity/watchlist/:id",
  requireFirebaseAuth,
  requireScope("identity:review"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const entryId = String(req.params.id);
    const [deleted] = await db
      .delete(watchlistHashes)
      .where(
        and(
          eq(watchlistHashes.id, entryId),
          eq(watchlistHashes.merchantId, ctx.selectedMerchantId)
        )
      )
      .returning();
    if (!deleted) throw new EraHttpError(404, "not_found", "Watchlist entry not found.");

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "identity.watchlist_removed",
      resourceType: "watchlist",
      resourceId: deleted.id,
      summary: `Removed blind-hashed watchlist entry "${deleted.label}".`,
    });

    res.status(204).end();
  })
);

operationsGapRouter.post(
  "/api/compliance/screen",
  requireFirebaseAuth,
  requireScope("identity:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        issuingCountry: z.string().trim().length(2).optional(),
        documentNumber: z.string().trim().min(4).max(64).optional(),
        email: z.string().trim().email().optional(),
        country: z.string().trim().length(2).optional(),
      })
      .refine((v) => Boolean(v.documentNumber || v.email || v.country), {
        message: "Provide a document number, email, or country code to screen.",
      })
      .refine((v) => !v.documentNumber || Boolean(v.issuingCountry), {
        message: "Provide a 2-letter issuing country code when screening a document number.",
      })
      .parse(req.body);

    const hits: Array<{
      source: "watchlist" | "duplicate_kyc" | "fraud_rule_email" | "fraud_rule_country";
      severity: "high" | "medium";
      detail: string;
      referenceId: string;
    }> = [];

    if (body.documentNumber && body.issuingCountry) {
      const blindHash = computeBlindHash(
        `id:${body.issuingCountry.toUpperCase()}`,
        normalizeDocumentNumber(body.documentNumber)
      );

      const [wlMatches, docMatches] = await Promise.all([
        db
          .select()
          .from(watchlistHashes)
          .where(
            and(
              eq(watchlistHashes.merchantId, ctx.selectedMerchantId),
              eq(watchlistHashes.blindHash, blindHash)
            )
          ),
        db
          .select({
            id: identityDocuments.id,
            status: identityDocuments.status,
            legalName: identityDocuments.legalName,
            maskedNumber: identityDocuments.maskedNumber,
          })
          .from(identityDocuments)
          .where(
            and(
              eq(identityDocuments.merchantId, ctx.selectedMerchantId),
              eq(identityDocuments.blindHash, blindHash)
            )
          )
          .limit(5),
      ]);

      for (const wl of wlMatches) {
        hits.push({
          source: "watchlist",
          severity: "high",
          detail: `Matches compliance watchlist "${wl.label}": ${wl.reason}`,
          referenceId: wl.id,
        });
      }
      for (const doc of docMatches) {
        hits.push({
          source: "duplicate_kyc",
          severity: "medium",
          detail: `Matches existing KYC submission (${doc.maskedNumber}, status: ${doc.status}).`,
          referenceId: doc.id,
        });
      }
    }

    if (body.email || body.country) {
      const activeRules = await db
        .select()
        .from(fraudRules)
        .where(
          and(
            eq(fraudRules.merchantId, ctx.selectedMerchantId),
            eq(fraudRules.active, true),
            or(
              eq(fraudRules.ruleType, "email_blocked"),
              eq(fraudRules.ruleType, "country_blocked")
            )
          )
        );

      const emailLower = body.email?.toLowerCase();
      const countryUpper = body.country?.toUpperCase();

      for (const rule of activeRules) {
        const list = rule.valueText
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean);
        if (
          rule.ruleType === "email_blocked" &&
          emailLower &&
          list.some((pattern) => emailLower.includes(pattern))
        ) {
          hits.push({
            source: "fraud_rule_email",
            severity: "high",
            detail: `Matches blocked email rule "${rule.name}".`,
            referenceId: rule.id,
          });
        }
        if (
          rule.ruleType === "country_blocked" &&
          countryUpper &&
          list.map((c) => c.toUpperCase()).includes(countryUpper)
        ) {
          hits.push({
            source: "fraud_rule_country",
            severity: "high",
            detail: `Matches blocked country rule "${rule.name}" (${countryUpper}).`,
            referenceId: rule.id,
          });
        }
      }
    }

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "compliance.screen_executed",
      resourceType: "compliance_screen",
      resourceId: crypto.randomUUID().slice(0, 12),
      summary: `Executed compliance screening (${hits.length} match${hits.length === 1 ? "" : "es"} found).`,
      metadata: {
        checkedDocument: Boolean(body.documentNumber),
        checkedEmail: Boolean(body.email),
        checkedCountry: Boolean(body.country),
        hitCount: hits.length,
      },
    });

    res.json({
      screenedAt: new Date().toISOString(),
      decision: hits.some((h) => h.severity === "high")
        ? "blocked"
        : hits.length > 0
          ? "review"
          : "clear",
      hitCount: hits.length,
      hits,
    });
  })
);

/* ------------------------------------------------------------------ */
/* 5. Signed Tamper-Evident Audit Anchor Bundle (WORM / SIEM Export)  */
/* ------------------------------------------------------------------ */

operationsGapRouter.post(
  "/api/operations/audit-anchor",
  requireFirebaseAuth,
  requireScope("trace:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const anchor = await buildSignedAuditAnchor(ctx.selectedMerchantId, ctx.email);

    await appendAuditEvent({
      ...auditMetaFromReq(req),
      action: "trace.anchor_generated",
      resourceType: "audit_anchor",
      resourceId: anchor.digestSha256.slice(0, 16),
      summary: `Generated ${anchor.signed ? "HMAC-SHA256 signed" : "SHA-256 rooted"} audit anchor (seq #${anchor.latestSeq ?? 0}, verified: ${anchor.chainVerified}).`,
      metadata: {
        signed: anchor.signed,
        chainVerified: anchor.chainVerified,
        totalChecked: anchor.totalChecked,
      },
    });

    res.status(201).json({ anchor });
  })
);
