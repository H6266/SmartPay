import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { Router, type NextFunction, type Response } from "express";
import { z, ZodError } from "zod";
import { db } from "../db/index.ts";
import {
  walletBeneficiaries,
  walletFxConversions,
  walletHolds,
  walletLedgerEntries,
  walletPaymentRequests,
  walletRecharges,
  wallets,
  walletTransfers,
} from "../db/schema.ts";
import { EraHttpError } from "../lib/atomic-ledger.ts";
import {
  getRailCatalogWithStatus,
  quoteFxConversion,
  SUPPORTED_CURRENCIES,
  SUPPORTED_METHODS,
  type SupportedCurrency,
} from "../lib/roles.ts";
import {
  convertWalletFxAtomically,
  createOrActivateWallet,
  createWalletHoldAtomically,
  ensureDefaultMerchantWallets,
  payoutFromWalletAtomically,
  payWalletRequestAtomically,
  rechargeWalletAtomically,
  serializeTransfer,
  serializeWallet,
  transferInternalWalletAtomically,
} from "../lib/wallet-engine.ts";
import { requireFirebaseAuth, requireScope, type AuthRequest } from "../middleware/auth.ts";

export const walletApiRouter: Router = Router();

const CurrencyEnum = z.enum(SUPPORTED_CURRENCIES);
const MethodEnum = z.enum(SUPPORTED_METHODS);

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
  console.error("Wallet API error:", err);
  res.status(500).json({ error: "internal_error", message: "Wallet operation failed." });
}

function wrap(fn: (req: AuthRequest, res: Response) => Promise<void>) {
  return (req: AuthRequest, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => handleError(res, err));
  };
}

function readIdempotencyKey(req: AuthRequest): string | undefined {
  const val = req.headers["idempotency-key"];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

/* Rail Catalog (All 8 Families + Live/Sandbox Status) */
walletApiRouter.get(
  "/api/rails",
  wrap(async (_req, res) => {
    res.json({ rails: getRailCatalogWithStatus() });
  })
);

/* List Merchant & Customer Wallets (auto-provisions default operating wallets) */
walletApiRouter.get(
  "/api/wallets",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    await ensureDefaultMerchantWallets(ctx.selectedMerchantId);

    const rows = await db
      .select()
      .from(wallets)
      .where(eq(wallets.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(wallets.isPrimary), wallets.ownerType, wallets.currency);

    res.json({ wallets: rows.map(serializeWallet) });
  })
);

/* Create / Activate a Currency Wallet for Merchant or Customer */
walletApiRouter.post(
  "/api/wallets",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        ownerType: z.enum(["merchant", "customer"]).default("merchant"),
        customerId: z.string().trim().optional().nullable(),
        currency: CurrencyEnum,
        label: z.string().trim().max(80).optional(),
      })
      .parse(req.body);

    const wallet = await createOrActivateWallet({
      merchantId: ctx.selectedMerchantId,
      ownerType: body.ownerType,
      customerId: body.customerId,
      currency: body.currency,
      label: body.label,
    });
    res.status(201).json({ wallet: serializeWallet(wallet) });
  })
);

/* Freeze / Unfreeze a Wallet */
walletApiRouter.patch(
  "/api/wallets/:id/status",
  requireFirebaseAuth,
  requireScope("policies:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z.object({ status: z.enum(["active", "frozen"]) }).parse(req.body);
    const [updated] = await db
      .update(wallets)
      .set({ status: body.status, updatedAt: new Date() })
      .where(and(eq(wallets.id, String(req.params.id)), eq(wallets.merchantId, ctx.selectedMerchantId)))
      .returning();
    if (!updated) throw new EraHttpError(404, "wallet_not_found", "Wallet not found.");
    res.json({ wallet: serializeWallet(updated) });
  })
);

/* Wallet Ledger Statement */
walletApiRouter.get(
  "/api/wallets/ledger",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const walletId = typeof req.query.walletId === "string" ? req.query.walletId.trim() : "";
    const rows = walletId
      ? await db
          .select()
          .from(walletLedgerEntries)
          .where(
            and(
              eq(walletLedgerEntries.merchantId, ctx.selectedMerchantId),
              eq(walletLedgerEntries.walletId, walletId)
            )
          )
          .orderBy(desc(walletLedgerEntries.createdAt))
          .limit(100)
      : await db
          .select()
          .from(walletLedgerEntries)
          .where(eq(walletLedgerEntries.merchantId, ctx.selectedMerchantId))
          .orderBy(desc(walletLedgerEntries.createdAt))
          .limit(100);

    res.json({
      entries: rows.map((e) => ({
        id: e.id,
        walletId: e.walletId,
        journalId: e.journalId,
        entryType: e.entryType,
        direction: e.direction,
        amountMinor: String(e.amountMinor),
        balanceAfterMinor: String(e.balanceAfterMinor),
        currency: e.currency,
        counterparty: e.counterparty,
        rail: e.rail,
        subProvider: e.subProvider,
        description: e.description,
        reference: e.reference,
        actorEmail: e.actorEmail,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  })
);

/* Place Reserve Hold on Wallet */
walletApiRouter.post(
  "/api/wallets/:id/holds",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        amountMinor: z.number().int().positive(),
        reason: z.string().trim().min(2).max(200),
      })
      .parse(req.body);
    const result = await createWalletHoldAtomically({
      merchantId: ctx.selectedMerchantId,
      walletId: String(req.params.id),
      amountMinor: body.amountMinor,
      reason: body.reason,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(201).json({
      hold: {
        id: result.hold.id,
        walletId: result.hold.walletId,
        amountMinor: String(result.hold.amountMinor),
        currency: result.hold.currency,
        reason: result.hold.reason,
        status: result.hold.status,
        createdAt: result.hold.createdAt.toISOString(),
      },
      wallet: result.wallet,
    });
  })
);

walletApiRouter.get(
  "/api/wallets/holds",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletHolds)
      .where(eq(walletHolds.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletHolds.createdAt))
      .limit(50);
    res.json({
      holds: rows.map((h) => ({
        id: h.id,
        walletId: h.walletId,
        amountMinor: String(h.amountMinor),
        currency: h.currency,
        reason: h.reason,
        status: h.status,
        createdAt: h.createdAt.toISOString(),
      })),
    });
  })
);

/* Recharge Wallet (All Payment Families Except Internal Wallet) */
walletApiRouter.post(
  "/api/wallets/:id/recharge",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        amountMinor: z.number().int().positive().max(1_000_000_000),
        paymentMethod: MethodEnum,
        subProvider: z.string().trim().min(1).max(60),
        accountHint: z.string().trim().max(120).optional(),
      })
      .parse(req.body);

    const outcome = await rechargeWalletAtomically({
      merchantId: ctx.selectedMerchantId,
      walletId: String(req.params.id),
      amountMinor: body.amountMinor,
      paymentMethod: body.paymentMethod,
      subProvider: body.subProvider,
      accountHint: body.accountHint,
      idempotencyKey: readIdempotencyKey(req),
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

walletApiRouter.get(
  "/api/wallets/recharges",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletRecharges)
      .where(eq(walletRecharges.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletRecharges.createdAt))
      .limit(50);

    res.json({
      recharges: rows.map((r) => ({
        id: r.id,
        walletId: r.walletId,
        amountMinor: String(r.amountMinor),
        feeMinor: String(r.feeMinor),
        netCreditedMinor: String(r.netCreditedMinor),
        currency: r.currency,
        paymentMethod: r.paymentMethod,
        subProvider: r.subProvider,
        provider: r.provider,
        mode: r.mode,
        status: r.status,
        accountHint: r.accountHint,
        externalReference: r.externalReference,
        journalId: r.journalId,
        fraudScore: r.fraudScore,
        fraudDecision: r.fraudDecision,
        createdByEmail: r.createdByEmail,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  })
);

/* List Wallet Transfers */
walletApiRouter.get(
  "/api/wallets/transfers",
  requireFirebaseAuth,
  requireScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletTransfers)
      .where(eq(walletTransfers.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletTransfers.createdAt))
      .limit(100);
    res.json({ transfers: rows.map(serializeTransfer) });
  })
);

/* Instant Internal Wallet-to-Wallet Transfer */
walletApiRouter.post(
  "/api/wallets/transfers/internal",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        sourceWalletId: z.string().trim().min(1),
        destinationWallet: z.string().trim().min(1),
        amountMinor: z.number().int().positive().max(1_000_000_000),
        memo: z.string().trim().max(240).optional(),
      })
      .parse(req.body);

    const outcome = await transferInternalWalletAtomically({
      merchantId: ctx.selectedMerchantId,
      sourceWalletId: body.sourceWalletId,
      destinationWalletNumberOrId: body.destinationWallet,
      amountMinor: body.amountMinor,
      memo: body.memo,
      idempotencyKey: readIdempotencyKey(req),
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

/* External Bank & Mobile Money Payouts (Instant, Scheduled, or Recurring) */
walletApiRouter.post(
  "/api/wallets/transfers/payout",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        sourceWalletId: z.string().trim().min(1),
        destinationRail: z.enum(["bank_transfer", "mobile_money"]),
        subProvider: z.string().trim().min(1).max(60),
        destinationLabel: z.string().trim().min(2).max(100),
        accountNumber: z.string().trim().min(4).max(80),
        beneficiaryId: z.string().trim().optional().nullable(),
        amountMinor: z.number().int().positive().max(1_000_000_000),
        scheduleKind: z.enum(["instant", "scheduled", "recurring"]).default("instant"),
        scheduledFor: z.string().trim().optional().nullable(),
        recurrenceRule: z.enum(["daily", "weekly", "biweekly", "monthly"]).optional().nullable(),
        memo: z.string().trim().max(240).optional(),
      })
      .parse(req.body);

    const outcome = await payoutFromWalletAtomically({
      merchantId: ctx.selectedMerchantId,
      sourceWalletId: body.sourceWalletId,
      destinationRail: body.destinationRail,
      subProvider: body.subProvider,
      destinationLabel: body.destinationLabel,
      accountNumber: body.accountNumber,
      beneficiaryId: body.beneficiaryId,
      amountMinor: body.amountMinor,
      scheduleKind: body.scheduleKind,
      scheduledFor: body.scheduledFor,
      recurrenceRule: body.recurrenceRule,
      memo: body.memo,
      idempotencyKey: readIdempotencyKey(req),
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

/* Bulk Multi-Recipient Transfers */
walletApiRouter.post(
  "/api/wallets/transfers/bulk",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        sourceWalletId: z.string().trim().min(1),
        items: z
          .array(
            z.object({
              recipient: z.string().trim().min(2).max(100),
              accountNumber: z.string().trim().min(3).max(80),
              destinationRail: z.enum(["smartpay_wallet", "bank_transfer", "mobile_money"]),
              subProvider: z.string().trim().default("internal_ledger"),
              amountMinor: z.number().int().positive(),
              memo: z.string().trim().max(180).optional(),
            })
          )
          .min(1)
          .max(25),
      })
      .parse(req.body);

    const batchId = `blk_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const results: Array<{ recipient: string; status: string; transferId?: string; error?: string }> = [];

    for (const item of body.items) {
      try {
        if (item.destinationRail === "smartpay_wallet") {
          const out = await transferInternalWalletAtomically({
            merchantId: ctx.selectedMerchantId,
            sourceWalletId: body.sourceWalletId,
            destinationWalletNumberOrId: item.accountNumber,
            amountMinor: item.amountMinor,
            memo: item.memo || `Bulk payout ${batchId}`,
            actorUid: ctx.firebaseUid,
            actorEmail: ctx.email,
            transferType: "bulk_item",
            bulkBatchId: batchId,
          });
          const t = out.body.transfer as { id: string } | undefined;
          results.push({ recipient: item.recipient, status: "completed", transferId: t?.id });
        } else {
          const out = await payoutFromWalletAtomically({
            merchantId: ctx.selectedMerchantId,
            sourceWalletId: body.sourceWalletId,
            destinationRail: item.destinationRail,
            subProvider: item.subProvider,
            destinationLabel: item.recipient,
            accountNumber: item.accountNumber,
            amountMinor: item.amountMinor,
            scheduleKind: "instant",
            memo: item.memo || `Bulk payout ${batchId}`,
            actorUid: ctx.firebaseUid,
            actorEmail: ctx.email,
          });
          const t = out.body.transfer as { id: string; status: string } | undefined;
          results.push({ recipient: item.recipient, status: t?.status ?? "completed", transferId: t?.id });
        }
      } catch (err) {
        results.push({
          recipient: item.recipient,
          status: "failed",
          error: err instanceof Error ? err.message : "Transfer failed",
        });
      }
    }

    res.status(201).json({ bulkBatchId: batchId, results });
  })
);

/* FX Quote & Conversion */
walletApiRouter.post(
  "/api/wallets/fx/quote",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const body = z
      .object({
        sourceCurrency: CurrencyEnum,
        targetCurrency: CurrencyEnum,
        sourceAmountMinor: z.number().int().positive(),
      })
      .parse(req.body);
    const quote = quoteFxConversion(
      body.sourceCurrency as SupportedCurrency,
      body.targetCurrency as SupportedCurrency,
      body.sourceAmountMinor
    );
    res.json({
      quote: {
        sourceCurrency: body.sourceCurrency,
        targetCurrency: body.targetCurrency,
        sourceAmountMinor: String(body.sourceAmountMinor),
        rateText: quote.rate.toFixed(6),
        feeMinor: String(quote.feeMinor),
        targetAmountMinor: String(quote.targetAmountMinor),
      },
    });
  })
);

walletApiRouter.post(
  "/api/wallets/fx/convert",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        sourceWalletId: z.string().trim().min(1),
        targetWalletId: z.string().trim().min(1),
        sourceAmountMinor: z.number().int().positive(),
      })
      .parse(req.body);

    const outcome = await convertWalletFxAtomically({
      merchantId: ctx.selectedMerchantId,
      sourceWalletId: body.sourceWalletId,
      targetWalletId: body.targetWalletId,
      sourceAmountMinor: body.sourceAmountMinor,
      idempotencyKey: readIdempotencyKey(req),
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.status(outcome.statusCode).json(outcome.body);
  })
);

walletApiRouter.get(
  "/api/wallets/fx/history",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletFxConversions)
      .where(eq(walletFxConversions.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletFxConversions.createdAt))
      .limit(50);

    res.json({
      conversions: rows.map((c) => ({
        id: c.id,
        sourceCurrency: c.sourceCurrency,
        targetCurrency: c.targetCurrency,
        sourceAmountMinor: String(c.sourceAmountMinor),
        feeMinor: String(c.feeMinor),
        rateText: c.rateText,
        targetAmountMinor: String(c.targetAmountMinor),
        journalId: c.journalId,
        actorEmail: c.actorEmail,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  })
);

/* Saved Beneficiaries */
walletApiRouter.get(
  "/api/wallets/beneficiaries",
  requireFirebaseAuth,
  requireScope("transfers:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletBeneficiaries)
      .where(eq(walletBeneficiaries.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletBeneficiaries.createdAt));

    res.json({
      beneficiaries: rows.map((b) => ({
        id: b.id,
        label: b.label,
        beneficiaryType: b.beneficiaryType,
        currency: b.currency,
        provider: b.provider,
        accountNumber: b.accountNumber,
        routingCode: b.routingCode,
        country: b.country,
        verified: b.verified,
        createdAt: b.createdAt.toISOString(),
      })),
    });
  })
);

walletApiRouter.post(
  "/api/wallets/beneficiaries",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        label: z.string().trim().min(2).max(100),
        beneficiaryType: z.enum(["smartpay_wallet", "bank_account", "mobile_money"]),
        currency: CurrencyEnum,
        provider: z.string().trim().min(2).max(60),
        accountNumber: z.string().trim().min(3).max(80),
        routingCode: z.string().trim().max(40).optional(),
        country: z.string().trim().length(2).default("GH"),
      })
      .parse(req.body);

    const [created] = await db
      .insert(walletBeneficiaries)
      .values({
        id: `ben_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        label: body.label,
        beneficiaryType: body.beneficiaryType,
        currency: body.currency,
        provider: body.provider,
        accountNumber: body.accountNumber,
        routingCode: body.routingCode ?? null,
        country: body.country.toUpperCase(),
        verified: true,
      })
      .returning();

    res.status(201).json({
      beneficiary: {
        id: created.id,
        label: created.label,
        beneficiaryType: created.beneficiaryType,
        currency: created.currency,
        provider: created.provider,
        accountNumber: created.accountNumber,
        routingCode: created.routingCode,
        country: created.country,
        verified: created.verified,
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

walletApiRouter.delete(
  "/api/wallets/beneficiaries/:id",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    await db
      .delete(walletBeneficiaries)
      .where(
        and(
          eq(walletBeneficiaries.id, String(req.params.id)),
          eq(walletBeneficiaries.merchantId, ctx.selectedMerchantId)
        )
      );
    res.status(204).end();
  })
);

/* Request Money Links & QR Transfers */
walletApiRouter.get(
  "/api/wallets/requests",
  requireFirebaseAuth,
  requireScope("payments:read"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const rows = await db
      .select()
      .from(walletPaymentRequests)
      .where(eq(walletPaymentRequests.merchantId, ctx.selectedMerchantId))
      .orderBy(desc(walletPaymentRequests.createdAt));

    res.json({
      requests: rows.map((r) => ({
        id: r.id,
        recipientWalletId: r.recipientWalletId,
        token: r.token,
        title: r.title,
        description: r.description,
        amountMinor: String(r.amountMinor),
        currency: r.currency,
        status: r.status,
        paidByWalletId: r.paidByWalletId,
        paidTransferId: r.paidTransferId,
        createdAt: r.createdAt.toISOString(),
        paidAt: r.paidAt?.toISOString() ?? null,
      })),
    });
  })
);

walletApiRouter.post(
  "/api/wallets/requests",
  requireFirebaseAuth,
  requireScope("payments:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z
      .object({
        recipientWalletId: z.string().trim().min(1),
        title: z.string().trim().min(2).max(120),
        description: z.string().trim().max(240).default(""),
        amountMinor: z.number().int().positive(),
      })
      .parse(req.body);

    const [wallet] = await db
      .select()
      .from(wallets)
      .where(
        and(
          eq(wallets.id, body.recipientWalletId),
          eq(wallets.merchantId, ctx.selectedMerchantId)
        )
      )
      .limit(1);
    if (!wallet) throw new EraHttpError(404, "wallet_not_found", "Recipient wallet not found.");

    const token = `spr_${crypto.randomBytes(6).toString("hex")}`;
    const [created] = await db
      .insert(walletPaymentRequests)
      .values({
        id: `wpr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        merchantId: ctx.selectedMerchantId,
        recipientWalletId: wallet.id,
        token,
        title: body.title,
        description: body.description,
        amountMinor: body.amountMinor,
        currency: wallet.currency,
        status: "pending",
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();

    res.status(201).json({
      request: {
        id: created.id,
        recipientWalletId: created.recipientWalletId,
        token: created.token,
        title: created.title,
        description: created.description,
        amountMinor: String(created.amountMinor),
        currency: created.currency,
        status: created.status,
        createdAt: created.createdAt.toISOString(),
      },
    });
  })
);

walletApiRouter.post(
  "/api/wallets/requests/:id/pay",
  requireFirebaseAuth,
  requireScope("transfers:write"),
  wrap(async (req, res) => {
    const ctx = req.eraAuth!;
    const body = z.object({ payerWalletId: z.string().trim().min(1) }).parse(req.body);
    const result = await payWalletRequestAtomically({
      merchantId: ctx.selectedMerchantId,
      requestId: String(req.params.id),
      payerWalletId: body.payerWalletId,
      actorUid: ctx.firebaseUid,
      actorEmail: ctx.email,
    });
    res.json(result);
  })
);
