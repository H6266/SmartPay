import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  apiAuditEvents,
  approvalPolicies,
  approvalRequests,
  checkoutSessions,
  fraudEvaluations,
  idempotencyRecords,
  invoices,
  ledgerEntries,
  merchantBalances,
  merchants,
  outboxEvents,
  paymentLinks,
  refundPolicies,
  refunds,
  settlementBatches,
  settlementBatchItems,
  transactions,
  transfers,
} from "../db/schema.ts";
import { evaluateFraudRules } from "./fraud-engine.ts";
import {
  selectProviderForRail,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "./roles.ts";
import {
  executeApprovedWalletPayoutInTx,
  rejectApprovedWalletPayoutInTx,
} from "./wallet-engine.ts";

export class EraHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "EraHttpError";
  }
}

export function hashPayload(value: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value ?? {}))
    .digest("hex");
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function checkStoredIdempotency(
  tx: DbTx,
  merchantId: string,
  key: string | undefined,
  payloadHash: string
): Promise<{ statusCode: number; body: Record<string, unknown> } | null> {
  if (!key) return null;
  const [existing] = await tx
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.merchantId, merchantId),
        eq(idempotencyRecords.key, key)
      )
    )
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

async function postCaptureLedgerAndSettlement(
  tx: DbTx,
  params: {
    transactionId: string;
    merchantId: string;
    amountMinor: number;
    currency: string;
    actorUid?: string | null;
    actorEmail?: string | null;
    invoiceId?: string | null;
    checkoutSessionId?: string | null;
    paymentLinkId?: string | null;
  }
): Promise<void> {
  const merchantPosting = `capture:${params.transactionId}:merchant`;
  const settlementPosting = `capture:${params.transactionId}:settlement`;
  const reference = `capture:${params.transactionId}`;

  await tx
    .insert(ledgerEntries)
    .values([
      {
        id: crypto.randomUUID(),
        transactionId: params.transactionId,
        merchantId: params.merchantId,
        account: `merchant:${params.merchantId}`,
        debitMinor: params.amountMinor,
        creditMinor: 0,
        currency: params.currency,
        reference,
        postingReference: merchantPosting,
      },
      {
        id: crypto.randomUUID(),
        transactionId: params.transactionId,
        merchantId: params.merchantId,
        account: `settlement:${params.currency}`,
        debitMinor: 0,
        creditMinor: params.amountMinor,
        currency: params.currency,
        reference,
        postingReference: settlementPosting,
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(merchantBalances)
    .values({
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      currency: params.currency,
      availableMinor: 0,
      pendingMinor: params.amountMinor,
      reservedMinor: 0,
      settledMinor: 0,
      refundedMinor: 0,
    })
    .onConflictDoUpdate({
      target: [merchantBalances.merchantId, merchantBalances.currency],
      set: {
        pendingMinor: sql`${merchantBalances.pendingMinor} + ${params.amountMinor}`,
        updatedAt: new Date(),
      },
    });

  const batchId = `set_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const scheduleAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await tx.insert(settlementBatches).values({
    id: batchId,
    merchantId: params.merchantId,
    currency: params.currency,
    totalAmountMinor: params.amountMinor,
    transactionCount: 1,
    status: "open",
    settlementType: "t1",
    scheduleAt,
  });

  await tx
    .insert(settlementBatchItems)
    .values({
      id: crypto.randomUUID(),
      batchId,
      transactionId: params.transactionId,
      merchantId: params.merchantId,
      amountMinor: params.amountMinor,
      currency: params.currency,
    })
    .onConflictDoNothing();

  if (params.checkoutSessionId) {
    await tx
      .update(checkoutSessions)
      .set({
        status: "completed",
        transactionId: params.transactionId,
        completedAt: new Date(),
      })
      .where(eq(checkoutSessions.id, params.checkoutSessionId));
  }

  if (params.paymentLinkId) {
    const [link] = await tx
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.id, params.paymentLinkId))
      .limit(1);
    if (link) {
      await tx
        .update(paymentLinks)
        .set({
          paymentCount: link.paymentCount + 1,
          active: link.reusable ? link.active : false,
          updatedAt: new Date(),
        })
        .where(eq(paymentLinks.id, link.id));
    }
  }

  if (params.invoiceId) {
    await tx
      .update(invoices)
      .set({
        status: "paid",
        paidAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(invoices.id, params.invoiceId),
          eq(invoices.merchantId, params.merchantId)
        )
      );
  }

  await tx.insert(outboxEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    topic: "payment.captured",
    payloadJson: JSON.stringify({
      transactionId: params.transactionId,
      amountMinor: params.amountMinor,
      currency: params.currency,
    }),
  });

  await tx.insert(apiAuditEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    actorUid: params.actorUid ?? null,
    actorEmail: params.actorEmail ?? null,
    action: "payment.captured",
    resourceType: "transaction",
    resourceId: params.transactionId,
    summary: `Captured ${params.amountMinor} ${params.currency} with balanced double-entry ledger posting.`,
    metadataJson: JSON.stringify({ batchId, invoiceId: params.invoiceId ?? null }),
  });
}

export async function executePaymentAtomically(input: {
  merchantId: string;
  amountMinor: number;
  currency: SupportedCurrency;
  paymentMethod: SupportedPaymentMethod;
  description?: string | null;
  customerId?: string | null;
  customerEmail?: string | null;
  customerCountry?: string | null;
  checkoutSessionId?: string | null;
  paymentLinkId?: string | null;
  invoiceId?: string | null;
  idempotencyKey?: string;
  actorUid?: string | null;
  actorEmail?: string | null;
  path?: string;
}) {
  const payloadHash = hashPayload({
    amountMinor: input.amountMinor,
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    description: input.description ?? null,
    customerEmail: input.customerEmail ?? null,
    checkoutSessionId: input.checkoutSessionId ?? null,
  });

  const fraud = await evaluateFraudRules({
    merchantId: input.merchantId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    customerEmail: input.customerEmail,
    customerCountry: input.customerCountry,
  });

  const { provider, mode } = selectProviderForRail(
    input.paymentMethod,
    input.currency
  );

  return db.transaction(async (tx) => {
    const replay = await checkStoredIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      payloadHash
    );
    if (replay) {
      return { fromCache: true, statusCode: replay.statusCode, body: replay.body };
    }

    const transactionId = `txn_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const providerReference = `${mode}_${provider}_${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 10)}`;

    const status =
      fraud.decision === "approve"
        ? "captured"
        : fraud.decision === "review"
          ? "pending"
          : "failed";
    const now = new Date();

    await tx.insert(transactions).values({
      id: transactionId,
      merchantId: input.merchantId,
      customerId: input.customerId ?? null,
      checkoutSessionId: input.checkoutSessionId ?? null,
      paymentLinkId: input.paymentLinkId ?? null,
      invoiceId: input.invoiceId ?? null,
      amountMinor: input.amountMinor,
      refundedAmountMinor: 0,
      currency: input.currency,
      paymentMethod: input.paymentMethod,
      provider,
      providerReference,
      status,
      fraudScore: fraud.score,
      fraudDecision: fraud.decision,
      description: input.description ?? null,
      customerEmail: input.customerEmail?.trim().toLowerCase() ?? null,
      customerCountry: input.customerCountry?.trim().toUpperCase() ?? null,
      failureReason:
        fraud.decision === "decline"
          ? `Declined by risk engine (score ${fraud.score})`
          : fraud.decision === "review"
            ? `Held for manual risk review (score ${fraud.score})`
            : null,
      idempotencyKey: input.idempotencyKey ?? null,
      authorizedAt: fraud.decision === "approve" ? now : null,
      capturedAt: fraud.decision === "approve" ? now : null,
    });

    await tx.insert(fraudEvaluations).values({
      id: crypto.randomUUID(),
      merchantId: input.merchantId,
      transactionId,
      score: fraud.score,
      decision: fraud.decision,
      triggeredRulesJson: JSON.stringify(fraud.triggeredRules),
      inputSnapshotJson: JSON.stringify(fraud.inputSnapshot),
    });

    if (fraud.decision === "approve") {
      await postCaptureLedgerAndSettlement(tx, {
        transactionId,
        merchantId: input.merchantId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        actorUid: input.actorUid,
        actorEmail: input.actorEmail,
        invoiceId: input.invoiceId,
        checkoutSessionId: input.checkoutSessionId,
        paymentLinkId: input.paymentLinkId,
      });
    } else {
      await tx.insert(apiAuditEvents).values({
        id: crypto.randomUUID(),
        merchantId: input.merchantId,
        actorUid: input.actorUid ?? null,
        actorEmail: input.actorEmail ?? null,
        action:
          fraud.decision === "review"
            ? "payment.flagged_for_review"
            : "payment.declined_risk",
        resourceType: "transaction",
        resourceId: transactionId,
        summary: `Risk engine returned ${fraud.decision} (score ${fraud.score}) for ${input.amountMinor} ${input.currency}.`,
        metadataJson: JSON.stringify({
          triggeredRules: fraud.triggeredRules.map((r) => r.name),
        }),
      });
    }

    const body: Record<string, unknown> = {
      result: {
        transactionId,
        status,
        amount: input.amountMinor,
        amountMinor: String(input.amountMinor),
        currency: input.currency,
        channel: input.paymentMethod,
        provider,
        providerMode: mode,
        providerReference,
        fraudScore: fraud.score,
        fraudDecision: fraud.decision,
        triggeredRules: fraud.triggeredRules,
        requiresRedirect: false,
        failureReason:
          fraud.decision === "decline"
            ? `Declined by risk engine (score ${fraud.score})`
            : undefined,
      },
      fromCache: false,
    };

    const statusCode = fraud.decision === "decline" ? 200 : 201;
    await saveIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      "POST",
      input.path ?? "/payments/initiate",
      payloadHash,
      statusCode,
      body
    );
    return { fromCache: false, statusCode, body };
  });
}

async function applyRefundInsideTx(
  tx: DbTx,
  params: {
    merchantId: string;
    transactionId: string;
    amountMinor: number;
    reason?: string | null;
    idempotencyKey?: string;
    approvalRequestId?: string | null;
    actorUid?: string | null;
    actorEmail?: string | null;
  }
) {
  const [txn] = await tx
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.id, params.transactionId),
        eq(transactions.merchantId, params.merchantId)
      )
    )
    .for("update");

  if (!txn) {
    throw new EraHttpError(404, "not_found", "Transaction not found.");
  }
  if (!["captured", "partially_refunded", "settled"].includes(txn.status)) {
    throw new EraHttpError(
      400,
      "invalid_state",
      `Refunds are not permitted for status "${txn.status}".`
    );
  }

  const remaining = txn.amountMinor - txn.refundedAmountMinor;
  if (params.amountMinor <= 0 || params.amountMinor > remaining) {
    throw new EraHttpError(
      400,
      "refund_amount_exceeds_remaining",
      `Refund amount exceeds remaining refundable balance (${remaining} ${txn.currency}).`
    );
  }

  const [policy] = await tx
    .select()
    .from(refundPolicies)
    .where(eq(refundPolicies.merchantId, params.merchantId))
    .limit(1);

  if (policy) {
    if (!policy.allowPartialRefunds && params.amountMinor < txn.amountMinor) {
      throw new EraHttpError(
        400,
        "validation_error",
        "Partial refunds are disabled by your merchant refund policy."
      );
    }
    const maxPctAmount = Math.floor(
      (txn.amountMinor * policy.maxRefundPercentage) / 100
    );
    if (txn.refundedAmountMinor + params.amountMinor > maxPctAmount) {
      throw new EraHttpError(
        400,
        "validation_error",
        `Refund exceeds maximum percentage (${policy.maxRefundPercentage}%).`
      );
    }
    if (
      policy.maxRefundAmountMinor !== null &&
      params.amountMinor > policy.maxRefundAmountMinor
    ) {
      throw new EraHttpError(
        400,
        "validation_error",
        `Refund exceeds maximum amount (${policy.maxRefundAmountMinor} ${txn.currency}).`
      );
    }
  }

  const refundId = `ref_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const newRefundedTotal = txn.refundedAmountMinor + params.amountMinor;
  const newStatus = newRefundedTotal >= txn.amountMinor ? "refunded" : "captured";

  await tx.insert(refunds).values({
    id: refundId,
    merchantId: params.merchantId,
    transactionId: txn.id,
    amountMinor: params.amountMinor,
    currency: txn.currency,
    status: "completed",
    providerReference: `rev_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`,
    reason: params.reason ?? null,
    idempotencyKey: params.idempotencyKey ?? null,
    approvalRequestId: params.approvalRequestId ?? null,
  });

  await tx
    .update(transactions)
    .set({
      refundedAmountMinor: newRefundedTotal,
      status: newStatus,
      updatedAt: new Date(),
    })
    .where(eq(transactions.id, txn.id));

  await tx.insert(ledgerEntries).values([
    {
      id: crypto.randomUUID(),
      transactionId: txn.id,
      merchantId: params.merchantId,
      account: `settlement:${txn.currency}`,
      debitMinor: params.amountMinor,
      creditMinor: 0,
      currency: txn.currency,
      reference: `refund:${refundId}`,
      postingReference: `refund:${refundId}:settlement`,
    },
    {
      id: crypto.randomUUID(),
      transactionId: txn.id,
      merchantId: params.merchantId,
      account: `merchant:${params.merchantId}`,
      debitMinor: 0,
      creditMinor: params.amountMinor,
      currency: txn.currency,
      reference: `refund:${refundId}`,
      postingReference: `refund:${refundId}:merchant`,
    },
  ]);

  await tx
    .insert(merchantBalances)
    .values({
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      currency: txn.currency,
      availableMinor: 0,
      pendingMinor: 0,
      reservedMinor: 0,
      settledMinor: 0,
      refundedMinor: params.amountMinor,
    })
    .onConflictDoUpdate({
      target: [merchantBalances.merchantId, merchantBalances.currency],
      set: {
        refundedMinor: sql`${merchantBalances.refundedMinor} + ${params.amountMinor}`,
        updatedAt: new Date(),
      },
    });

  await tx.insert(outboxEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    topic: "refund.completed",
    payloadJson: JSON.stringify({
      refundId,
      transactionId: txn.id,
      amountMinor: params.amountMinor,
      currency: txn.currency,
    }),
  });

  await tx.insert(apiAuditEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    actorUid: params.actorUid ?? null,
    actorEmail: params.actorEmail ?? null,
    action: "refund.completed",
    resourceType: "refund",
    resourceId: refundId,
    summary: `Refunded ${params.amountMinor} ${txn.currency} for transaction ${txn.id}.`,
    metadataJson: JSON.stringify({ approvalRequestId: params.approvalRequestId ?? null }),
  });

  return {
    id: refundId,
    transactionId: txn.id,
    amountMinor: String(params.amountMinor),
    currency: txn.currency,
    status: "completed",
  };
}

export async function requestOrExecuteRefundAtomically(input: {
  merchantId: string;
  transactionId: string;
  amountMinor: number;
  reason?: string | null;
  idempotencyKey?: string;
  actorUid: string;
  actorEmail: string;
}) {
  const payloadHash = hashPayload({
    transactionId: input.transactionId,
    amountMinor: input.amountMinor,
    reason: input.reason ?? null,
  });

  return db.transaction(async (tx) => {
    const replay = await checkStoredIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      payloadHash
    );
    if (replay) return replay;

    const [txn] = await tx
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, input.transactionId),
          eq(transactions.merchantId, input.merchantId)
        )
      )
      .limit(1);

    if (!txn) {
      throw new EraHttpError(404, "not_found", "Transaction not found.");
    }

    const [policy] = await tx
      .select()
      .from(approvalPolicies)
      .where(
        and(
          eq(approvalPolicies.merchantId, input.merchantId),
          eq(approvalPolicies.actionType, "refund"),
          eq(approvalPolicies.currency, txn.currency),
          eq(approvalPolicies.active, true)
        )
      )
      .limit(1);

    if (policy && input.amountMinor >= policy.thresholdMinor) {
      const approvalId = `apr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await tx.insert(approvalRequests).values({
        id: approvalId,
        merchantId: input.merchantId,
        policyId: policy.id,
        actionType: "refund",
        currency: txn.currency,
        amountMinor: input.amountMinor,
        payloadJson: JSON.stringify({
          transactionId: input.transactionId,
          amountMinor: input.amountMinor,
          reason: input.reason ?? null,
        }),
        requestedByUid: input.actorUid,
        requestedByEmail: input.actorEmail,
        requiredApprovers: policy.requiredApprovers,
        reason: input.reason ?? `Refund exceeds approval threshold (${policy.thresholdMinor} ${txn.currency})`,
        status: "pending",
      });

      await tx.insert(apiAuditEvents).values({
        id: crypto.randomUUID(),
        merchantId: input.merchantId,
        actorUid: input.actorUid,
        actorEmail: input.actorEmail,
        action: "approval.requested",
        resourceType: "approval_request",
        resourceId: approvalId,
        summary: `Refund of ${input.amountMinor} ${txn.currency} queued for approval.`,
      });

      const body = {
        status: "pending_approval",
        approvalRequestId: approvalId,
        message: `Refund requires ${policy.requiredApprovers} approval(s) under your merchant policy.`,
      };
      await saveIdempotency(
        tx,
        input.merchantId,
        input.idempotencyKey,
        "POST",
        `/payments/${input.transactionId}/refund`,
        payloadHash,
        202,
        body
      );
      return { statusCode: 202, body };
    }

    const refund = await applyRefundInsideTx(tx, input);
    const body = { refund, status: "completed" };
    await saveIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      "POST",
      `/payments/${input.transactionId}/refund`,
      payloadHash,
      201,
      body
    );
    return { statusCode: 201, body };
  });
}

async function applyTransferInsideTx(
  tx: DbTx,
  params: {
    merchantId: string;
    sourceAccount: string;
    destinationAccount: string;
    amountMinor: number;
    currency: string;
    description?: string | null;
    idempotencyKey: string;
    approvalRequestId?: string | null;
    actorUid?: string | null;
    actorEmail?: string | null;
  }
) {
  const transferId = `trf_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  await tx.insert(transfers).values({
    id: transferId,
    merchantId: params.merchantId,
    sourceAccount: params.sourceAccount,
    destinationAccount: params.destinationAccount,
    amountMinor: params.amountMinor,
    currency: params.currency,
    status: "completed",
    provider: "era_ledger",
    providerReference: `led_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`,
    description: params.description ?? null,
    idempotencyKey: params.idempotencyKey,
    approvalRequestId: params.approvalRequestId ?? null,
  });

  await tx.insert(ledgerEntries).values([
    {
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      account: params.sourceAccount,
      debitMinor: 0,
      creditMinor: params.amountMinor,
      currency: params.currency,
      reference: `transfer:${transferId}`,
      postingReference: `transfer:${transferId}:source`,
    },
    {
      id: crypto.randomUUID(),
      merchantId: params.merchantId,
      account: params.destinationAccount,
      debitMinor: params.amountMinor,
      creditMinor: 0,
      currency: params.currency,
      reference: `transfer:${transferId}`,
      postingReference: `transfer:${transferId}:destination`,
    },
  ]);

  await tx.insert(outboxEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    topic: "transfer.completed",
    payloadJson: JSON.stringify({
      transferId,
      amountMinor: params.amountMinor,
      currency: params.currency,
    }),
  });

  await tx.insert(apiAuditEvents).values({
    id: crypto.randomUUID(),
    merchantId: params.merchantId,
    actorUid: params.actorUid ?? null,
    actorEmail: params.actorEmail ?? null,
    action: "transfer.completed",
    resourceType: "transfer",
    resourceId: transferId,
    summary: `Transferred ${params.amountMinor} ${params.currency} from ${params.sourceAccount} to ${params.destinationAccount}.`,
  });

  return {
    id: transferId,
    merchantId: params.merchantId,
    sourceAccount: params.sourceAccount,
    destinationAccount: params.destinationAccount,
    amountMinor: String(params.amountMinor),
    currency: params.currency,
    status: "completed",
    provider: "era_ledger",
    description: params.description ?? null,
    idempotencyKey: params.idempotencyKey,
    createdAt: new Date().toISOString(),
  };
}

export async function requestOrExecuteTransferAtomically(input: {
  merchantId: string;
  sourceAccount: string;
  destinationAccount: string;
  amountMinor: number;
  currency: string;
  description?: string | null;
  idempotencyKey: string;
  actorUid: string;
  actorEmail: string;
}) {
  const payloadHash = hashPayload({
    sourceAccount: input.sourceAccount,
    destinationAccount: input.destinationAccount,
    amountMinor: input.amountMinor,
    currency: input.currency,
  });

  return db.transaction(async (tx) => {
    const replay = await checkStoredIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      payloadHash
    );
    if (replay) return { ...replay, fromCache: true };

    const [policy] = await tx
      .select()
      .from(approvalPolicies)
      .where(
        and(
          eq(approvalPolicies.merchantId, input.merchantId),
          eq(approvalPolicies.actionType, "transfer"),
          eq(approvalPolicies.currency, input.currency),
          eq(approvalPolicies.active, true)
        )
      )
      .limit(1);

    if (policy && input.amountMinor >= policy.thresholdMinor) {
      const approvalId = `apr_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await tx.insert(approvalRequests).values({
        id: approvalId,
        merchantId: input.merchantId,
        policyId: policy.id,
        actionType: "transfer",
        currency: input.currency,
        amountMinor: input.amountMinor,
        payloadJson: JSON.stringify({
          sourceAccount: input.sourceAccount,
          destinationAccount: input.destinationAccount,
          amountMinor: input.amountMinor,
          currency: input.currency,
          description: input.description ?? null,
          idempotencyKey: input.idempotencyKey,
        }),
        requestedByUid: input.actorUid,
        requestedByEmail: input.actorEmail,
        requiredApprovers: policy.requiredApprovers,
        reason: input.description ?? `Transfer exceeds approval threshold (${policy.thresholdMinor} ${input.currency})`,
        status: "pending",
      });

      const body = {
        status: "pending_approval",
        approvalRequestId: approvalId,
        result: {
          status: "pending_approval",
          approvalRequestId: approvalId,
        },
        message: `Transfer requires ${policy.requiredApprovers} approval(s) under your merchant policy.`,
      };
      await saveIdempotency(
        tx,
        input.merchantId,
        input.idempotencyKey,
        "POST",
        "/transfers/create",
        payloadHash,
        202,
        body
      );
      return { statusCode: 202, body, fromCache: false };
    }

    const result = await applyTransferInsideTx(tx, input);
    const body = { result, fromCache: false };
    await saveIdempotency(
      tx,
      input.merchantId,
      input.idempotencyKey,
      "POST",
      "/transfers/create",
      payloadHash,
      201,
      body
    );
    return { statusCode: 201, body, fromCache: false };
  });
}

export async function resolveFraudReviewAtomically(input: {
  merchantId: string;
  evaluationId: string;
  decision: "approve" | "decline";
  notes: string;
  reviewerUid: string;
  reviewerEmail: string;
}) {
  return db.transaction(async (tx) => {
    const [evaluation] = await tx
      .select()
      .from(fraudEvaluations)
      .where(
        and(
          eq(fraudEvaluations.id, input.evaluationId),
          eq(fraudEvaluations.merchantId, input.merchantId)
        )
      )
      .for("update");

    if (!evaluation) {
      throw new EraHttpError(404, "not_found", "Risk evaluation not found.");
    }
    if (evaluation.resolvedAt) {
      throw new EraHttpError(409, "already_resolved", "This review has already been resolved.");
    }

    await tx
      .update(fraudEvaluations)
      .set({
        decision: input.decision,
        reviewerUid: input.reviewerUid,
        reviewerEmail: input.reviewerEmail,
        reviewerNotes: input.notes,
        resolvedAt: new Date(),
      })
      .where(eq(fraudEvaluations.id, evaluation.id));

    if (evaluation.transactionId) {
      const [txn] = await tx
        .select()
        .from(transactions)
        .where(eq(transactions.id, evaluation.transactionId))
        .for("update");

      if (txn && txn.status === "pending") {
        if (input.decision === "approve") {
          await tx
            .update(transactions)
            .set({
              status: "captured",
              fraudDecision: "approve",
              authorizedAt: new Date(),
              capturedAt: new Date(),
              failureReason: null,
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, txn.id));

          await postCaptureLedgerAndSettlement(tx, {
            transactionId: txn.id,
            merchantId: txn.merchantId,
            amountMinor: txn.amountMinor,
            currency: txn.currency,
            actorUid: input.reviewerUid,
            actorEmail: input.reviewerEmail,
            invoiceId: txn.invoiceId,
            checkoutSessionId: txn.checkoutSessionId,
            paymentLinkId: txn.paymentLinkId,
          });
        } else {
          await tx
            .update(transactions)
            .set({
              status: "failed",
              fraudDecision: "decline",
              failureReason: input.notes || "Declined during manual risk review",
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, txn.id));

          await tx.insert(apiAuditEvents).values({
            id: crypto.randomUUID(),
            merchantId: txn.merchantId,
            actorUid: input.reviewerUid,
            actorEmail: input.reviewerEmail,
            action: "risk_review.declined",
            resourceType: "transaction",
            resourceId: txn.id,
            summary: `Risk review declined transaction ${txn.id}: ${input.notes || "No note"}`,
          });
        }
      }
    }

    return { evaluationId: evaluation.id, decision: input.decision };
  });
}

export async function resolveApprovalRequestAtomically(input: {
  merchantId: string;
  requestId: string;
  decision: "approve" | "reject";
  comment: string;
  approverUid: string;
  approverEmail: string;
  approverRole: string;
}) {
  return db.transaction(async (tx) => {
    const [requestRow] = await tx
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, input.requestId),
          eq(approvalRequests.merchantId, input.merchantId)
        )
      )
      .for("update");

    if (!requestRow) {
      throw new EraHttpError(404, "not_found", "Approval request not found.");
    }
    if (requestRow.status !== "pending") {
      throw new EraHttpError(409, "already_resolved", "This approval request is already resolved.");
    }
    const [merchantRow] = await tx
      .select({ requireIndependentApproval: merchants.requireIndependentApproval })
      .from(merchants)
      .where(eq(merchants.id, input.merchantId))
      .limit(1);
    const strictDualControl = merchantRow?.requireIndependentApproval ?? true;

    if (
      input.decision === "approve" &&
      requestRow.requestedByUid === input.approverUid &&
      (strictDualControl || input.approverRole !== "owner")
    ) {
      throw new EraHttpError(
        403,
        "self_approval_forbidden",
        strictDualControl
          ? "Strict dual-control is active: a second independent approver must approve this request."
          : "An independent approver must approve this request."
      );
    }

    const approvals = JSON.parse(requestRow.approvalsJson) as Array<{
      uid: string;
      email: string;
      decision: string;
      comment: string;
      at: string;
    }>;

    if (approvals.some((a) => a.uid === input.approverUid)) {
      throw new EraHttpError(409, "duplicate_vote", "You have already recorded a decision on this request.");
    }

    approvals.push({
      uid: input.approverUid,
      email: input.approverEmail,
      decision: input.decision,
      comment: input.comment,
      at: new Date().toISOString(),
    });

    const payload = JSON.parse(requestRow.payloadJson) as Record<string, unknown>;
    const isWalletPayout =
      payload.kind === "wallet_payout" ||
      (typeof payload.sourceWalletId === "string" && payload.sourceWalletId.length > 0);

    if (input.decision === "reject") {
      await tx
        .update(approvalRequests)
        .set({
          status: "rejected",
          approvalsJson: JSON.stringify(approvals),
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(approvalRequests.id, requestRow.id));

      if (isWalletPayout) {
        await rejectApprovedWalletPayoutInTx(tx, {
          merchantId: input.merchantId,
          approvalRequestId: requestRow.id,
        });
      }

      await tx.insert(apiAuditEvents).values({
        id: crypto.randomUUID(),
        merchantId: input.merchantId,
        actorUid: input.approverUid,
        actorEmail: input.approverEmail,
        action: "approval.rejected",
        resourceType: "approval_request",
        resourceId: requestRow.id,
        summary: `Rejected ${requestRow.actionType} approval request (${requestRow.amountMinor} ${requestRow.currency}).`,
      });
      return { status: "rejected", executed: false };
    }

    const approveCount = approvals.filter((a) => a.decision === "approve").length;
    if (approveCount < requestRow.requiredApprovers) {
      await tx
        .update(approvalRequests)
        .set({
          approvalsJson: JSON.stringify(approvals),
          updatedAt: new Date(),
        })
        .where(eq(approvalRequests.id, requestRow.id));
      return {
        status: "pending",
        executed: false,
        approvalsCollected: approveCount,
        approvalsRequired: requestRow.requiredApprovers,
      };
    }

    if (requestRow.actionType === "refund") {
      await applyRefundInsideTx(tx, {
        merchantId: input.merchantId,
        transactionId: String(payload.transactionId),
        amountMinor: Number(payload.amountMinor),
        reason: payload.reason ? String(payload.reason) : null,
        approvalRequestId: requestRow.id,
        actorUid: input.approverUid,
        actorEmail: input.approverEmail,
      });
    } else if (requestRow.actionType === "transfer" && isWalletPayout) {
      await executeApprovedWalletPayoutInTx(tx, {
        merchantId: input.merchantId,
        approvalRequestId: requestRow.id,
        payload,
        approverUid: input.approverUid,
        approverEmail: input.approverEmail,
      });
    } else if (requestRow.actionType === "transfer") {
      const sourceAccount =
        typeof payload.sourceAccount === "string" ? payload.sourceAccount.trim() : "";
      const destinationAccount =
        typeof payload.destinationAccount === "string" ? payload.destinationAccount.trim() : "";
      if (!sourceAccount || !destinationAccount) {
        throw new EraHttpError(
          400,
          "invalid_approval_payload",
          "Transfer approval payload is missing valid source or destination account."
        );
      }
      await applyTransferInsideTx(tx, {
        merchantId: input.merchantId,
        sourceAccount,
        destinationAccount,
        amountMinor: Number(payload.amountMinor),
        currency: String(payload.currency),
        description: payload.description ? String(payload.description) : null,
        idempotencyKey: String(payload.idempotencyKey ?? `apr_${requestRow.id}`),
        approvalRequestId: requestRow.id,
        actorUid: input.approverUid,
        actorEmail: input.approverEmail,
      });
    }

    await tx
      .update(approvalRequests)
      .set({
        status: "approved",
        approvalsJson: JSON.stringify(approvals),
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(approvalRequests.id, requestRow.id));

    return { status: "approved", executed: true };
  });
}
