import crypto from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  apiAuditEvents,
  approvalPolicies,
  approvalRequests,
  customers,
  idempotencyRecords,
  walletBeneficiaries,
  walletFxConversions,
  walletHolds,
  walletLedgerEntries,
  walletPaymentRequests,
  walletRecharges,
  wallets,
  walletTransfers,
} from "../db/schema.ts";
import { EraHttpError, hashPayload } from "./atomic-ledger.ts";
import { evaluateFraudRules } from "./fraud-engine.ts";
import {
  PAYMENT_RAIL_CATALOG,
  quoteFxConversion,
  selectProviderForRail,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "./roles.ts";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function makeWalletNumber(currency: string): string {
  const digits = crypto.randomInt(10000000, 99999999);
  return `SPW-${currency}-${digits}`;
}

async function checkIdempotency(
  tx: DbTx,
  merchantId: string,
  key: string | undefined,
  payloadHash: string
): Promise<{ statusCode: number; body: Record<string, unknown> } | null> {
  if (!key) return null;
  const [existing] = await tx
    .select()
    .from(idempotencyRecords)
    .where(and(eq(idempotencyRecords.merchantId, merchantId), eq(idempotencyRecords.key, key)))
    .limit(1);
  if (!existing) return null;
  if (existing.payloadHash !== payloadHash) {
    throw new EraHttpError(
      409,
      "idempotency_key_conflict",
      "This idempotency key was already used with a different request payload."
    );
  }
  return {
    statusCode: existing.statusCode,
    body: JSON.parse(existing.responseJson) as Record<string, unknown>,
  };
}

async function saveIdempotency(
  tx: DbTx,
  merchantId: string,
  key: string | undefined,
  method: string,
  path: string,
  payloadHash: string,
  statusCode: number,
  body: Record<string, unknown>
): Promise<void> {
  if (!key) return;
  await tx
    .insert(idempotencyRecords)
    .values({
      id: crypto.randomUUID(),
      merchantId,
      key,
      method,
      path,
      payloadHash,
      statusCode,
      responseJson: JSON.stringify(body),
    })
    .onConflictDoNothing();
}

async function lockWalletsInOrder(
  tx: DbTx,
  walletIds: string[]
): Promise<Map<string, typeof wallets.$inferSelect>> {
  const uniqueIds = [...new Set(walletIds)].sort();
  const rows = await tx
    .select()
    .from(wallets)
    .where(inArray(wallets.id, uniqueIds))
    .orderBy(asc(wallets.id))
    .for("update");
  const map = new Map<string, typeof wallets.$inferSelect>();
  for (const row of rows) map.set(row.id, row);
  return map;
}

export async function ensureDefaultMerchantWallets(merchantId: string): Promise<void> {
  const defaults: Array<{ currency: SupportedCurrency; label: string; isPrimary: boolean }> = [
    { currency: "USD", label: "USD Operating Wallet", isPrimary: true },
    { currency: "GHS", label: "GHS Operating Wallet", isPrimary: false },
    { currency: "EUR", label: "EUR Operating Wallet", isPrimary: false },
  ];

  for (const item of defaults) {
    await db
      .insert(wallets)
      .values({
        id: `wal_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        walletNumber: makeWalletNumber(item.currency),
        merchantId,
        ownerType: "merchant",
        ownerKey: "merchant",
        customerId: null,
        currency: item.currency,
        label: item.label,
        availableMinor: 0,
        pendingMinor: 0,
        reservedMinor: 0,
        status: "active",
        isPrimary: item.isPrimary,
      })
      .onConflictDoNothing();
  }
}

export async function createOrActivateWallet(params: {
  merchantId: string;
  ownerType: "merchant" | "customer";
  customerId?: string | null;
  currency: SupportedCurrency;
  label?: string;
}): Promise<typeof wallets.$inferSelect> {
  let ownerKey = "merchant";
  let defaultLabel = `${params.currency} Operating Wallet`;

  if (params.ownerType === "customer") {
    if (!params.customerId) {
      throw new EraHttpError(400, "customer_required", "Select a customer for a customer wallet.");
    }
    const [cust] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, params.customerId), eq(customers.merchantId, params.merchantId)))
      .limit(1);
    if (!cust) {
      throw new EraHttpError(404, "customer_not_found", "Customer not found in this workspace.");
    }
    ownerKey = cust.id;
    defaultLabel = `${cust.name} · ${params.currency} Wallet`;
  }

  const [existing] = await db
    .select()
    .from(wallets)
    .where(
      and(
        eq(wallets.merchantId, params.merchantId),
        eq(wallets.ownerType, params.ownerType),
        eq(wallets.ownerKey, ownerKey),
        eq(wallets.currency, params.currency)
      )
    )
    .limit(1);

  if (existing) return existing;

  const [created] = await db
    .insert(wallets)
    .values({
      id: `wal_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      walletNumber: makeWalletNumber(params.currency),
      merchantId: params.merchantId,
      ownerType: params.ownerType,
      ownerKey,
      customerId: params.ownerType === "customer" ? ownerKey : null,
      currency: params.currency,
      label: params.label?.trim() || defaultLabel,
      availableMinor: 0,
      pendingMinor: 0,
      reservedMinor: 0,
      status: "active",
      isPrimary: false,
    })
    .returning();

  return created;
}

export async function rechargeWalletAtomically(params: {
  merchantId: string;
  walletId: string;
  amountMinor: number;
  paymentMethod: SupportedPaymentMethod;
  subProvider: string;
  accountHint?: string;
  idempotencyKey?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const payloadHash = hashPayload({
    action: "wallet_recharge",
    walletId: params.walletId,
    amountMinor: params.amountMinor,
    paymentMethod: params.paymentMethod,
    subProvider: params.subProvider,
    accountHint: params.accountHint ?? "",
  });

  if (params.paymentMethod === "smartpay_wallet") {
    throw new EraHttpError(
      400,
      "invalid_recharge_rail",
      "Use the Transfer Hub to move funds from another SmartPay wallet."
    );
  }

  const railDef = PAYMENT_RAIL_CATALOG.find((r) => r.id === params.paymentMethod);
  if (!railDef || !railDef.supportsRecharge) {
    throw new EraHttpError(400, "unsupported_rail", "Selected payment rail cannot recharge a wallet.");
  }
  const subDef = railDef.subProviders.find((s) => s.id === params.subProvider) ?? railDef.subProviders[0];
  const feeMinor = Math.max(0, Math.round((params.amountMinor * subDef.feeBps) / 10000));
  const netCreditedMinor = params.amountMinor - feeMinor;
  if (netCreditedMinor <= 0) {
    throw new EraHttpError(400, "amount_too_small", "Recharge amount must exceed processing fee.");
  }

  return db.transaction(async (tx) => {
    const replay = await checkIdempotency(tx, params.merchantId, params.idempotencyKey, payloadHash);
    if (replay) return replay;

    const locked = await lockWalletsInOrder(tx, [params.walletId]);
    const wallet = locked.get(params.walletId);
    if (!wallet || wallet.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "wallet_not_found", "Target wallet not found.");
    }
    if (wallet.status !== "active") {
      throw new EraHttpError(409, "wallet_not_active", `Wallet is ${wallet.status} and cannot receive funds.`);
    }

    const fraud = await evaluateFraudRules({
      merchantId: params.merchantId,
      amountMinor: params.amountMinor,
      currency: wallet.currency as SupportedCurrency,
      paymentMethod: params.paymentMethod,
      customerEmail: params.actorEmail,
      customerCountry: "GH",
    });

    if (fraud.decision === "decline") {
      throw new EraHttpError(
        422,
        "risk_declined",
        `Recharge blocked by risk rule (score ${fraud.score}/100).`
      );
    }

    const providerInfo = selectProviderForRail(
      params.paymentMethod,
      wallet.currency as SupportedCurrency
    );
    const journalId = `jrn_rch_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const rechargeId = `rch_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const nextBalance = Number(wallet.availableMinor) + netCreditedMinor;

    const [updatedWallet] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} + ${netCreditedMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(wallets.id, wallet.id))
      .returning();

    const [recharge] = await tx
      .insert(walletRecharges)
      .values({
        id: rechargeId,
        walletId: wallet.id,
        merchantId: params.merchantId,
        amountMinor: params.amountMinor,
        feeMinor,
        netCreditedMinor,
        currency: wallet.currency,
        paymentMethod: params.paymentMethod,
        subProvider: subDef.id,
        provider: providerInfo.provider,
        mode: providerInfo.mode,
        status: "completed",
        accountHint: params.accountHint?.trim() || null,
        externalReference: `${providerInfo.provider}_${crypto.randomUUID().slice(0, 10)}`,
        idempotencyKey: params.idempotencyKey ?? null,
        journalId,
        fraudScore: fraud.score,
        fraudDecision: fraud.decision,
        createdByEmail: params.actorEmail,
      })
      .returning();

    await tx.insert(walletLedgerEntries).values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      merchantId: params.merchantId,
      journalId,
      entryType: "recharge",
      direction: "credit",
      amountMinor: netCreditedMinor,
      balanceAfterMinor: Number(updatedWallet?.availableMinor ?? nextBalance),
      currency: wallet.currency,
      counterparty: `${railDef.shortLabel} · ${subDef.label}`,
      rail: params.paymentMethod,
      subProvider: subDef.id,
      description: `Wallet recharge via ${subDef.label}${feeMinor > 0 ? ` (fee ${feeMinor} minor)` : ""}`,
      reference: `rch:${rechargeId}:credit`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    });

    await tx.insert(apiAuditEvents).values({
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: "wallet.recharged",
      resourceType: "wallet",
      resourceId: wallet.id,
      summary: `Recharged ${wallet.currency} wallet via ${subDef.label} (${providerInfo.mode})`,
      metadataJson: JSON.stringify({ rechargeId, amountMinor: params.amountMinor, feeMinor, netCreditedMinor }),
    });

    const responseBody: Record<string, unknown> = {
      recharge: {
        id: recharge.id,
        walletId: recharge.walletId,
        amountMinor: String(recharge.amountMinor),
        feeMinor: String(recharge.feeMinor),
        netCreditedMinor: String(recharge.netCreditedMinor),
        currency: recharge.currency,
        paymentMethod: recharge.paymentMethod,
        subProvider: recharge.subProvider,
        provider: recharge.provider,
        mode: recharge.mode,
        status: recharge.status,
        externalReference: recharge.externalReference,
        journalId: recharge.journalId,
        fraudScore: recharge.fraudScore,
        fraudDecision: recharge.fraudDecision,
        createdAt: recharge.createdAt.toISOString(),
      },
      wallet: serializeWallet(updatedWallet ?? wallet),
    };

    await saveIdempotency(
      tx,
      params.merchantId,
      params.idempotencyKey,
      "POST",
      `/api/wallets/${wallet.id}/recharge`,
      payloadHash,
      201,
      responseBody
    );

    return { statusCode: 201, body: responseBody };
  });
}

export async function transferInternalWalletAtomically(params: {
  merchantId: string;
  sourceWalletId: string;
  destinationWalletNumberOrId: string;
  amountMinor: number;
  memo?: string;
  idempotencyKey?: string;
  actorUid: string;
  actorEmail: string;
  transferType?: "internal" | "request_payment" | "bulk_item";
  bulkBatchId?: string | null;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const payloadHash = hashPayload({
    action: "wallet_internal_transfer",
    sourceWalletId: params.sourceWalletId,
    destination: params.destinationWalletNumberOrId,
    amountMinor: params.amountMinor,
    memo: params.memo ?? "",
  });

  return db.transaction(async (tx) => {
    const replay = await checkIdempotency(tx, params.merchantId, params.idempotencyKey, payloadHash);
    if (replay) return replay;

    const targetRef = params.destinationWalletNumberOrId.trim();
    const [destLookup] = await tx
      .select()
      .from(wallets)
      .where(
        and(
          eq(wallets.merchantId, params.merchantId),
          sql`(${wallets.id} = ${targetRef} OR upper(${wallets.walletNumber}) = upper(${targetRef}))`
        )
      )
      .limit(1);

    if (!destLookup) {
      throw new EraHttpError(
        404,
        "destination_not_found",
        "Destination SmartPay wallet was not found in this workspace."
      );
    }
    if (destLookup.id === params.sourceWalletId) {
      throw new EraHttpError(400, "same_wallet", "Source and destination wallets must be different.");
    }

    const locked = await lockWalletsInOrder(tx, [params.sourceWalletId, destLookup.id]);
    const source = locked.get(params.sourceWalletId);
    const dest = locked.get(destLookup.id);
    if (!source || source.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "source_not_found", "Source wallet not found.");
    }
    if (!dest) {
      throw new EraHttpError(404, "destination_not_found", "Destination wallet not found.");
    }
    if (source.status !== "active" || dest.status !== "active") {
      throw new EraHttpError(409, "wallet_not_active", "Both wallets must be active to transfer.");
    }
    if (source.currency !== dest.currency) {
      throw new EraHttpError(
        400,
        "currency_mismatch",
        `Use FX Conversion to transfer between ${source.currency} and ${dest.currency} wallets.`
      );
    }
    if (Number(source.availableMinor) < params.amountMinor) {
      throw new EraHttpError(
        400,
        "insufficient_balance",
        `Insufficient ${source.currency} balance in ${source.label}.`
      );
    }

    const journalId = `jrn_trf_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const transferId = `wtr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    const [updatedSource] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} - ${params.amountMinor}`,
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, source.id), sql`${wallets.availableMinor} >= ${params.amountMinor}`))
      .returning();

    if (!updatedSource) {
      throw new EraHttpError(400, "insufficient_balance", "Insufficient available balance.");
    }

    const [updatedDest] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} + ${params.amountMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(wallets.id, dest.id))
      .returning();

    const [transfer] = await tx
      .insert(walletTransfers)
      .values({
        id: transferId,
        merchantId: params.merchantId,
        sourceWalletId: source.id,
        destinationWalletId: dest.id,
        transferType: params.transferType ?? "internal",
        bulkBatchId: params.bulkBatchId ?? null,
        destinationLabel: `${dest.label} (${dest.walletNumber})`,
        destinationRail: "smartpay_wallet",
        destinationSubProvider: "internal_ledger",
        amountMinor: params.amountMinor,
        feeMinor: 0,
        currency: source.currency,
        scheduleKind: "instant",
        memo: params.memo?.trim() ?? "",
        status: "completed",
        idempotencyKey: params.idempotencyKey ?? null,
        journalId,
        createdByEmail: params.actorEmail,
        executedAt: new Date(),
      })
      .returning();

    await tx.insert(walletLedgerEntries).values([
      {
        id: crypto.randomUUID(),
        walletId: source.id,
        merchantId: params.merchantId,
        journalId,
        entryType: "transfer_out",
        direction: "debit",
        amountMinor: params.amountMinor,
        balanceAfterMinor: Number(updatedSource.availableMinor),
        currency: source.currency,
        counterparty: `${dest.label} (${dest.walletNumber})`,
        rail: "smartpay_wallet",
        subProvider: "internal_ledger",
        description: params.memo?.trim() || `Instant transfer to ${dest.walletNumber}`,
        reference: `wtr:${transferId}:debit`,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      },
      {
        id: crypto.randomUUID(),
        walletId: dest.id,
        merchantId: params.merchantId,
        journalId,
        entryType: "transfer_in",
        direction: "credit",
        amountMinor: params.amountMinor,
        balanceAfterMinor: Number(updatedDest.availableMinor),
        currency: dest.currency,
        counterparty: `${source.label} (${source.walletNumber})`,
        rail: "smartpay_wallet",
        subProvider: "internal_ledger",
        description: params.memo?.trim() || `Instant transfer from ${source.walletNumber}`,
        reference: `wtr:${transferId}:credit`,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      },
    ]);

    const body: Record<string, unknown> = {
      transfer: serializeTransfer(transfer),
      sourceWallet: serializeWallet(updatedSource),
      destinationWallet: serializeWallet(updatedDest),
    };

    await saveIdempotency(
      tx,
      params.merchantId,
      params.idempotencyKey,
      "POST",
      "/api/wallets/transfers/internal",
      payloadHash,
      201,
      body
    );

    return { statusCode: 201, body };
  });
}

export async function payoutFromWalletAtomically(params: {
  merchantId: string;
  sourceWalletId: string;
  destinationRail: "bank_transfer" | "mobile_money";
  subProvider: string;
  destinationLabel: string;
  accountNumber: string;
  beneficiaryId?: string | null;
  amountMinor: number;
  scheduleKind: "instant" | "scheduled" | "recurring";
  scheduledFor?: string | null;
  recurrenceRule?: string | null;
  memo?: string;
  idempotencyKey?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const payloadHash = hashPayload({
    action: "wallet_payout",
    sourceWalletId: params.sourceWalletId,
    destinationRail: params.destinationRail,
    subProvider: params.subProvider,
    accountNumber: params.accountNumber,
    amountMinor: params.amountMinor,
    scheduleKind: params.scheduleKind,
    scheduledFor: params.scheduledFor ?? null,
  });

  const railDef = PAYMENT_RAIL_CATALOG.find((r) => r.id === params.destinationRail);
  const subDef = railDef?.subProviders.find((s) => s.id === params.subProvider) ?? railDef?.subProviders[0];
  const feeMinor = subDef ? Math.max(0, Math.round((params.amountMinor * subDef.feeBps) / 10000)) : 0;
  const totalDebit = params.amountMinor + feeMinor;

  return db.transaction(async (tx) => {
    const replay = await checkIdempotency(tx, params.merchantId, params.idempotencyKey, payloadHash);
    if (replay) return replay;

    const locked = await lockWalletsInOrder(tx, [params.sourceWalletId]);
    const source = locked.get(params.sourceWalletId);
    if (!source || source.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "source_not_found", "Source wallet not found.");
    }
    if (source.status !== "active") {
      throw new EraHttpError(409, "wallet_not_active", `Source wallet is ${source.status}.`);
    }

    // Check dual-control approval policy
    const [policy] = await tx
      .select()
      .from(approvalPolicies)
      .where(
        and(
          eq(approvalPolicies.merchantId, params.merchantId),
          eq(approvalPolicies.actionType, "transfer"),
          eq(approvalPolicies.currency, source.currency),
          eq(approvalPolicies.active, true)
        )
      )
      .limit(1);

    const requiresApproval = Boolean(policy && params.amountMinor >= Number(policy.thresholdMinor));
    const isScheduled = params.scheduleKind !== "instant";
    const transferId = `wtr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    if (requiresApproval) {
      const approvalId = `apr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await tx.insert(approvalRequests).values({
        id: approvalId,
        merchantId: params.merchantId,
        policyId: policy!.id,
        actionType: "transfer",
        currency: source.currency,
        amountMinor: params.amountMinor,
        payloadJson: JSON.stringify({
          ...params,
          kind: "wallet_payout",
          transferId,
          feeMinor,
          subProviderId: subDef?.id ?? params.subProvider,
          subProviderLabel: subDef?.label ?? params.subProvider,
        }),
        requestedByUid: params.actorUid,
        requestedByEmail: params.actorEmail,
        requiredApprovers: policy!.requiredApprovers,
        reason: params.memo?.trim() || `Wallet payout to ${params.destinationLabel}`,
        status: "pending",
      });

      const [transfer] = await tx
        .insert(walletTransfers)
        .values({
          id: transferId,
          merchantId: params.merchantId,
          sourceWalletId: source.id,
          beneficiaryId: params.beneficiaryId ?? null,
          transferType: params.destinationRail === "bank_transfer" ? "bank_payout" : "mobile_money_payout",
          destinationLabel: `${params.destinationLabel} (${params.accountNumber})`,
          destinationRail: params.destinationRail,
          destinationSubProvider: subDef?.id ?? params.subProvider,
          amountMinor: params.amountMinor,
          feeMinor,
          currency: source.currency,
          scheduleKind: params.scheduleKind,
          scheduledFor: params.scheduledFor ? new Date(params.scheduledFor) : null,
          recurrenceRule: params.recurrenceRule ?? null,
          memo: params.memo?.trim() ?? "",
          status: "pending_approval",
          idempotencyKey: params.idempotencyKey ?? null,
          approvalRequestId: approvalId,
          createdByEmail: params.actorEmail,
        })
        .returning();

      const body = { transfer: serializeTransfer(transfer), approvalRequestId: approvalId };
      await saveIdempotency(tx, params.merchantId, params.idempotencyKey, "POST", "/api/wallets/transfers/payout", payloadHash, 202, body);
      return { statusCode: 202, body };
    }

    if (isScheduled) {
      const [transfer] = await tx
        .insert(walletTransfers)
        .values({
          id: transferId,
          merchantId: params.merchantId,
          sourceWalletId: source.id,
          beneficiaryId: params.beneficiaryId ?? null,
          transferType: params.destinationRail === "bank_transfer" ? "bank_payout" : "mobile_money_payout",
          destinationLabel: `${params.destinationLabel} (${params.accountNumber})`,
          destinationRail: params.destinationRail,
          destinationSubProvider: subDef?.id ?? params.subProvider,
          amountMinor: params.amountMinor,
          feeMinor,
          currency: source.currency,
          scheduleKind: params.scheduleKind,
          scheduledFor: params.scheduledFor ? new Date(params.scheduledFor) : new Date(Date.now() + 86400000),
          recurrenceRule: params.recurrenceRule ?? null,
          memo: params.memo?.trim() ?? "",
          status: "scheduled",
          idempotencyKey: params.idempotencyKey ?? null,
          createdByEmail: params.actorEmail,
        })
        .returning();

      const body = { transfer: serializeTransfer(transfer), wallet: serializeWallet(source) };
      await saveIdempotency(tx, params.merchantId, params.idempotencyKey, "POST", "/api/wallets/transfers/payout", payloadHash, 201, body);
      return { statusCode: 201, body };
    }

    if (Number(source.availableMinor) < totalDebit) {
      throw new EraHttpError(
        400,
        "insufficient_balance",
        `Insufficient ${source.currency} balance (need ${totalDebit} minor units including fee).`
      );
    }

    const journalId = `jrn_pay_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const [updatedSource] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} - ${totalDebit}`,
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, source.id), sql`${wallets.availableMinor} >= ${totalDebit}`))
      .returning();

    if (!updatedSource) {
      throw new EraHttpError(400, "insufficient_balance", "Insufficient available balance.");
    }

    const [transfer] = await tx
      .insert(walletTransfers)
      .values({
        id: transferId,
        merchantId: params.merchantId,
        sourceWalletId: source.id,
        beneficiaryId: params.beneficiaryId ?? null,
        transferType: params.destinationRail === "bank_transfer" ? "bank_payout" : "mobile_money_payout",
        destinationLabel: `${params.destinationLabel} (${params.accountNumber})`,
        destinationRail: params.destinationRail,
        destinationSubProvider: subDef?.id ?? params.subProvider,
        amountMinor: params.amountMinor,
        feeMinor,
        currency: source.currency,
        scheduleKind: "instant",
        memo: params.memo?.trim() ?? "",
        status: "completed",
        idempotencyKey: params.idempotencyKey ?? null,
        journalId,
        createdByEmail: params.actorEmail,
        executedAt: new Date(),
      })
      .returning();

    await tx.insert(walletLedgerEntries).values({
      id: crypto.randomUUID(),
      walletId: source.id,
      merchantId: params.merchantId,
      journalId,
      entryType: "transfer_out",
      direction: "debit",
      amountMinor: totalDebit,
      balanceAfterMinor: Number(updatedSource.availableMinor),
      currency: source.currency,
      counterparty: `${params.destinationLabel} · ${subDef?.label ?? params.subProvider}`,
      rail: params.destinationRail,
      subProvider: subDef?.id ?? params.subProvider,
      description: params.memo?.trim() || `Payout to ${params.accountNumber}`,
      reference: `wtr:${transferId}:payout`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    });

    const body = { transfer: serializeTransfer(transfer), wallet: serializeWallet(updatedSource) };
    await saveIdempotency(tx, params.merchantId, params.idempotencyKey, "POST", "/api/wallets/transfers/payout", payloadHash, 201, body);
    return { statusCode: 201, body };
  });
}

export async function convertWalletFxAtomically(params: {
  merchantId: string;
  sourceWalletId: string;
  targetWalletId: string;
  sourceAmountMinor: number;
  idempotencyKey?: string;
  actorUid: string;
  actorEmail: string;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const payloadHash = hashPayload({
    action: "wallet_fx",
    sourceWalletId: params.sourceWalletId,
    targetWalletId: params.targetWalletId,
    sourceAmountMinor: params.sourceAmountMinor,
  });

  return db.transaction(async (tx) => {
    const replay = await checkIdempotency(tx, params.merchantId, params.idempotencyKey, payloadHash);
    if (replay) return replay;

    if (params.sourceWalletId === params.targetWalletId) {
      throw new EraHttpError(400, "same_wallet", "Choose two different currency wallets for FX conversion.");
    }

    const locked = await lockWalletsInOrder(tx, [params.sourceWalletId, params.targetWalletId]);
    const source = locked.get(params.sourceWalletId);
    const target = locked.get(params.targetWalletId);
    if (!source || !target || source.merchantId !== params.merchantId || target.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "wallet_not_found", "Source or target wallet not found.");
    }
    if (source.currency === target.currency) {
      throw new EraHttpError(400, "same_currency", "Wallets share the same currency. Use internal transfer instead.");
    }
    if (source.status !== "active" || target.status !== "active") {
      throw new EraHttpError(409, "wallet_not_active", "Both wallets must be active.");
    }
    if (Number(source.availableMinor) < params.sourceAmountMinor) {
      throw new EraHttpError(400, "insufficient_balance", `Insufficient ${source.currency} balance.`);
    }

    const quote = quoteFxConversion(
      source.currency as SupportedCurrency,
      target.currency as SupportedCurrency,
      params.sourceAmountMinor
    );
    const rateText = quote.rate.toFixed(6);
    const journalId = `jrn_fx_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const fxId = `fx_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

    const [updatedSource] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} - ${params.sourceAmountMinor}`,
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, source.id), sql`${wallets.availableMinor} >= ${params.sourceAmountMinor}`))
      .returning();

    if (!updatedSource) {
      throw new EraHttpError(400, "insufficient_balance", "Insufficient available balance.");
    }

    const [updatedTarget] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} + ${quote.targetAmountMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(wallets.id, target.id))
      .returning();

    const [conversion] = await tx
      .insert(walletFxConversions)
      .values({
        id: fxId,
        merchantId: params.merchantId,
        sourceWalletId: source.id,
        targetWalletId: target.id,
        sourceCurrency: source.currency,
        targetCurrency: target.currency,
        sourceAmountMinor: params.sourceAmountMinor,
        feeMinor: quote.feeMinor,
        rateText,
        targetAmountMinor: quote.targetAmountMinor,
        journalId,
        actorEmail: params.actorEmail,
      })
      .returning();

    const transferId = `wtr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    await tx.insert(walletTransfers).values({
      id: transferId,
      merchantId: params.merchantId,
      sourceWalletId: source.id,
      destinationWalletId: target.id,
      transferType: "fx_conversion",
      destinationLabel: `${target.label} (${target.currency})`,
      destinationRail: "smartpay_wallet",
      destinationSubProvider: "fx_desk",
      amountMinor: params.sourceAmountMinor,
      feeMinor: quote.feeMinor,
      currency: source.currency,
      targetCurrency: target.currency,
      convertedAmountMinor: quote.targetAmountMinor,
      fxRateText: rateText,
      scheduleKind: "instant",
      memo: `FX conversion 1 ${source.currency} = ${rateText} ${target.currency}`,
      status: "completed",
      idempotencyKey: params.idempotencyKey ?? null,
      journalId,
      createdByEmail: params.actorEmail,
      executedAt: new Date(),
    });

    await tx.insert(walletLedgerEntries).values([
      {
        id: crypto.randomUUID(),
        walletId: source.id,
        merchantId: params.merchantId,
        journalId,
        entryType: "fx_out",
        direction: "debit",
        amountMinor: params.sourceAmountMinor,
        balanceAfterMinor: Number(updatedSource.availableMinor),
        currency: source.currency,
        counterparty: `FX Swap → ${target.currency}`,
        rail: "smartpay_wallet",
        subProvider: "fx_desk",
        description: `Converted ${source.currency} to ${target.currency} @ ${rateText}`,
        reference: `fx:${fxId}:debit`,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      },
      {
        id: crypto.randomUUID(),
        walletId: target.id,
        merchantId: params.merchantId,
        journalId,
        entryType: "fx_in",
        direction: "credit",
        amountMinor: quote.targetAmountMinor,
        balanceAfterMinor: Number(updatedTarget.availableMinor),
        currency: target.currency,
        counterparty: `FX Swap ← ${source.currency}`,
        rail: "smartpay_wallet",
        subProvider: "fx_desk",
        description: `Received ${target.currency} from ${source.currency} @ ${rateText}`,
        reference: `fx:${fxId}:credit`,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      },
    ]);

    const body: Record<string, unknown> = {
      conversion: {
        id: conversion.id,
        sourceCurrency: conversion.sourceCurrency,
        targetCurrency: conversion.targetCurrency,
        sourceAmountMinor: String(conversion.sourceAmountMinor),
        feeMinor: String(conversion.feeMinor),
        rateText: conversion.rateText,
        targetAmountMinor: String(conversion.targetAmountMinor),
        journalId: conversion.journalId,
        createdAt: conversion.createdAt.toISOString(),
      },
      sourceWallet: serializeWallet(updatedSource),
      targetWallet: serializeWallet(updatedTarget),
    };

    await saveIdempotency(tx, params.merchantId, params.idempotencyKey, "POST", "/api/wallets/fx/convert", payloadHash, 201, body);
    return { statusCode: 201, body };
  });
}

export async function createWalletHoldAtomically(params: {
  merchantId: string;
  walletId: string;
  amountMinor: number;
  reason: string;
  actorUid: string;
  actorEmail: string;
}) {
  return db.transaction(async (tx) => {
    const locked = await lockWalletsInOrder(tx, [params.walletId]);
    const wallet = locked.get(params.walletId);
    if (!wallet || wallet.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "wallet_not_found", "Wallet not found.");
    }
    if (Number(wallet.availableMinor) < params.amountMinor) {
      throw new EraHttpError(400, "insufficient_balance", "Insufficient available balance to place hold.");
    }

    const [updated] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} - ${params.amountMinor}`,
        reservedMinor: sql`${wallets.reservedMinor} + ${params.amountMinor}`,
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, wallet.id), sql`${wallets.availableMinor} >= ${params.amountMinor}`))
      .returning();

    const holdId = `hld_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const [hold] = await tx
      .insert(walletHolds)
      .values({
        id: holdId,
        walletId: wallet.id,
        merchantId: params.merchantId,
        amountMinor: params.amountMinor,
        currency: wallet.currency,
        reason: params.reason,
        status: "active",
      })
      .returning();

    await tx.insert(walletLedgerEntries).values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      merchantId: params.merchantId,
      journalId: `jrn_hld_${holdId}`,
      entryType: "hold",
      direction: "debit",
      amountMinor: params.amountMinor,
      balanceAfterMinor: Number(updated.availableMinor),
      currency: wallet.currency,
      counterparty: "Reserve Hold",
      description: params.reason,
      reference: `hld:${holdId}:place`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    });

    return { hold, wallet: serializeWallet(updated) };
  });
}

export async function executeApprovedWalletPayoutInTx(
  tx: DbTx,
  params: {
    merchantId: string;
    approvalRequestId: string;
    payload: Record<string, unknown>;
    approverUid: string;
    approverEmail: string;
  }
) {
  const [transfer] = await tx
    .select()
    .from(walletTransfers)
    .where(
      and(
        eq(walletTransfers.merchantId, params.merchantId),
        eq(walletTransfers.approvalRequestId, params.approvalRequestId)
      )
    )
    .for("update");

  if (!transfer) {
    throw new EraHttpError(
      404,
      "transfer_not_found",
      "Linked wallet payout record was not found for this approval request."
    );
  }
  if (transfer.status !== "pending_approval") {
    throw new EraHttpError(
      409,
      "invalid_state",
      `Wallet payout is already ${transfer.status}.`
    );
  }

  if (transfer.scheduleKind !== "instant") {
    const [scheduled] = await tx
      .update(walletTransfers)
      .set({
        status: "scheduled",
        scheduledFor: transfer.scheduledFor ?? new Date(Date.now() + 86400000),
      })
      .where(eq(walletTransfers.id, transfer.id))
      .returning();

    await tx.insert(apiAuditEvents).values({
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      actorUid: params.approverUid,
      actorEmail: params.approverEmail,
      action: "wallet_payout.approved_scheduled",
      resourceType: "wallet_transfer",
      resourceId: transfer.id,
      summary: `Approved scheduled wallet payout ${transfer.id} (${transfer.amountMinor} ${transfer.currency}).`,
    });

    return scheduled;
  }

  const locked = await lockWalletsInOrder(tx, [transfer.sourceWalletId]);
  const source = locked.get(transfer.sourceWalletId);
  if (!source || source.merchantId !== params.merchantId) {
    throw new EraHttpError(404, "source_not_found", "Source wallet not found.");
  }
  if (source.status !== "active") {
    throw new EraHttpError(409, "wallet_not_active", `Source wallet is ${source.status}.`);
  }

  const totalDebit = Number(transfer.amountMinor) + Number(transfer.feeMinor);
  if (Number(source.availableMinor) < totalDebit) {
    throw new EraHttpError(
      400,
      "insufficient_balance",
      `Insufficient ${source.currency} balance (need ${totalDebit} minor units including fee).`
    );
  }

  const [updatedSource] = await tx
    .update(wallets)
    .set({
      availableMinor: sql`${wallets.availableMinor} - ${totalDebit}`,
      updatedAt: new Date(),
    })
    .where(and(eq(wallets.id, source.id), sql`${wallets.availableMinor} >= ${totalDebit}`))
    .returning();

  if (!updatedSource) {
    throw new EraHttpError(400, "insufficient_balance", "Insufficient available balance.");
  }

  const journalId = `jrn_pay_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const [completed] = await tx
    .update(walletTransfers)
    .set({
      status: "completed",
      journalId,
      executedAt: new Date(),
    })
    .where(eq(walletTransfers.id, transfer.id))
    .returning();

  const subProviderLabel =
    typeof params.payload.subProviderLabel === "string" && params.payload.subProviderLabel
      ? params.payload.subProviderLabel
      : transfer.destinationSubProvider ?? transfer.destinationRail;

  await tx.insert(walletLedgerEntries).values({
    id: crypto.randomUUID(),
    walletId: source.id,
    merchantId: params.merchantId,
    journalId,
    entryType: "transfer_out",
    direction: "debit",
    amountMinor: totalDebit,
    balanceAfterMinor: Number(updatedSource.availableMinor),
    currency: source.currency,
    counterparty: `${transfer.destinationLabel} · ${subProviderLabel}`,
    rail: transfer.destinationRail,
    subProvider: transfer.destinationSubProvider,
    description: transfer.memo || `Approved payout to ${transfer.destinationLabel}`,
    reference: `wtr:${transfer.id}:payout`,
    actorUid: params.approverUid,
    actorEmail: params.approverEmail,
  });

  await tx.insert(apiAuditEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    actorUid: params.approverUid,
    actorEmail: params.approverEmail,
    action: "wallet_payout.approved",
    resourceType: "wallet_transfer",
    resourceId: transfer.id,
    summary: `Approved and debited wallet payout ${transfer.id} (${totalDebit} ${source.currency} total).`,
  });

  return completed;
}

export async function rejectApprovedWalletPayoutInTx(
  tx: DbTx,
  params: {
    merchantId: string;
    approvalRequestId: string;
  }
) {
  await tx
    .update(walletTransfers)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(walletTransfers.merchantId, params.merchantId),
        eq(walletTransfers.approvalRequestId, params.approvalRequestId),
        eq(walletTransfers.status, "pending_approval")
      )
    );
}

export async function releaseWalletHoldAtomically(params: {
  merchantId: string;
  holdId: string;
  actorUid: string;
  actorEmail: string;
}) {
  return db.transaction(async (tx) => {
    const [hold] = await tx
      .select()
      .from(walletHolds)
      .where(
        and(eq(walletHolds.id, params.holdId), eq(walletHolds.merchantId, params.merchantId))
      )
      .for("update");

    if (!hold) {
      throw new EraHttpError(404, "hold_not_found", "Wallet hold not found.");
    }
    if (hold.status !== "active") {
      throw new EraHttpError(409, "invalid_state", `Wallet hold is already ${hold.status}.`);
    }

    const locked = await lockWalletsInOrder(tx, [hold.walletId]);
    const wallet = locked.get(hold.walletId);
    if (!wallet || wallet.merchantId !== params.merchantId) {
      throw new EraHttpError(404, "wallet_not_found", "Wallet not found.");
    }

    const [updatedWallet] = await tx
      .update(wallets)
      .set({
        availableMinor: sql`${wallets.availableMinor} + ${hold.amountMinor}`,
        reservedMinor: sql`GREATEST(0, ${wallets.reservedMinor} - ${hold.amountMinor})`,
        updatedAt: new Date(),
      })
      .where(eq(wallets.id, wallet.id))
      .returning();

    const [releasedHold] = await tx
      .update(walletHolds)
      .set({ status: "released", releasedAt: new Date() })
      .where(eq(walletHolds.id, hold.id))
      .returning();

    await tx.insert(walletLedgerEntries).values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      merchantId: params.merchantId,
      journalId: `jrn_rel_${hold.id}`,
      entryType: "release",
      direction: "credit",
      amountMinor: hold.amountMinor,
      balanceAfterMinor: Number(updatedWallet.availableMinor),
      currency: wallet.currency,
      counterparty: "Reserve Hold Release",
      description: `Released hold: ${hold.reason}`,
      reference: `hld:${hold.id}:release`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    });

    return {
      hold: {
        id: releasedHold.id,
        walletId: releasedHold.walletId,
        amountMinor: String(releasedHold.amountMinor),
        currency: releasedHold.currency,
        reason: releasedHold.reason,
        status: releasedHold.status,
        createdAt: releasedHold.createdAt.toISOString(),
        releasedAt: releasedHold.releasedAt?.toISOString() ?? null,
      },
      wallet: serializeWallet(updatedWallet),
    };
  });
}

export async function payWalletRequestAtomically(params: {
  merchantId: string;
  requestId: string;
  payerWalletId: string;
  actorUid: string;
  actorEmail: string;
}) {
  const [reqRow] = await db
    .select()
    .from(walletPaymentRequests)
    .where(
      and(
        eq(walletPaymentRequests.id, params.requestId),
        eq(walletPaymentRequests.merchantId, params.merchantId)
      )
    )
    .limit(1);
  if (!reqRow) throw new EraHttpError(404, "request_not_found", "Payment request not found.");
  if (reqRow.status !== "pending") {
    throw new EraHttpError(409, "already_resolved", `Payment request is already ${reqRow.status}.`);
  }

  const res = await transferInternalWalletAtomically({
    merchantId: params.merchantId,
    sourceWalletId: params.payerWalletId,
    destinationWalletNumberOrId: reqRow.recipientWalletId,
    amountMinor: Number(reqRow.amountMinor),
    memo: `Paid request: ${reqRow.title}`,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    transferType: "request_payment",
    idempotencyKey: `payreq:${reqRow.id}:${params.payerWalletId}`,
  });

  const transferData = res.body.transfer as { id: string } | undefined;
  await db
    .update(walletPaymentRequests)
    .set({
      status: "paid",
      paidByWalletId: params.payerWalletId,
      paidTransferId: transferData?.id ?? null,
      paidAt: new Date(),
    })
    .where(
      and(
        eq(walletPaymentRequests.id, reqRow.id),
        eq(walletPaymentRequests.status, "pending")
      )
    );

  return res.body;
}

export function serializeWallet(row: typeof wallets.$inferSelect) {
  return {
    id: row.id,
    walletNumber: row.walletNumber,
    merchantId: row.merchantId,
    ownerType: row.ownerType as "merchant" | "customer",
    customerId: row.customerId,
    currency: row.currency,
    label: row.label,
    availableMinor: String(row.availableMinor),
    pendingMinor: String(row.pendingMinor),
    reservedMinor: String(row.reservedMinor),
    status: row.status as "active" | "frozen" | "closed",
    isPrimary: row.isPrimary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeTransfer(row: typeof walletTransfers.$inferSelect) {
  return {
    id: row.id,
    merchantId: row.merchantId,
    sourceWalletId: row.sourceWalletId,
    destinationWalletId: row.destinationWalletId,
    beneficiaryId: row.beneficiaryId,
    transferType: row.transferType,
    bulkBatchId: row.bulkBatchId,
    destinationLabel: row.destinationLabel,
    destinationRail: row.destinationRail,
    destinationSubProvider: row.destinationSubProvider,
    amountMinor: String(row.amountMinor),
    feeMinor: String(row.feeMinor),
    currency: row.currency,
    targetCurrency: row.targetCurrency,
    convertedAmountMinor: row.convertedAmountMinor !== null ? String(row.convertedAmountMinor) : null,
    fxRateText: row.fxRateText,
    scheduleKind: row.scheduleKind,
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    recurrenceRule: row.recurrenceRule,
    memo: row.memo,
    status: row.status,
    journalId: row.journalId,
    approvalRequestId: row.approvalRequestId,
    createdByEmail: row.createdByEmail,
    createdAt: row.createdAt.toISOString(),
    executedAt: row.executedAt?.toISOString() ?? null,
  };
}

export { walletBeneficiaries };
