import crypto from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  apiKeys,
  approvalRequests,
  fraudEvaluations,
  identityDocuments,
  ledgerEntries,
  merchants,
  outboxEvents,
  reconciliationRecords,
  transactions,
  walletLedgerEntries,
  wallets,
  watchlistHashes,
  webhookDeliveries,
} from "../db/schema.ts";
import { verifyAuditChain, type ChainVerificationResult } from "./audit-chain.ts";
import { isEncryptionConfigured, sha256Hex } from "./crypto-vault.ts";
import { getKycProviderStatus } from "./kyc-provider.ts";

export interface CurrencyLedgerProof {
  currency: string;
  totalDebitMinor: string;
  totalCreditMinor: string;
  differenceMinor: string;
  balanced: boolean;
  postingCount: number;
}

export interface WalletCurrencyProof {
  currency: string;
  totalAvailableMinor: string;
  totalPendingMinor: string;
  totalReservedMinor: string;
  walletCount: number;
  ledgerEntryCount: number;
}

export interface IntegrationCheckItem {
  id: string;
  label: string;
  category: "core" | "security" | "rails" | "compliance" | "messaging" | "infra";
  status: "configured" | "fallback" | "missing";
  detail: string;
}

export interface OperationsOverview {
  generatedAt: string;
  ledgerProofs: {
    paymentLedger: CurrencyLedgerProof[];
    walletSummary: WalletCurrencyProof[];
    allPaymentLedgersBalanced: boolean;
  };
  queues: {
    openReconciliations: number;
    mismatchedReconciliations: number;
    matchedReconciliations: number;
    pendingOutbox: number;
    failedOutbox: number;
    failedWebhooks: number;
    pendingApprovals: number;
    openRiskReviews: number;
    expiringKycDocs30d: number;
    flaggedKycDocs: number;
    staleApiKeys: number;
    watchlistCount: number;
  };
  auditChain: ChainVerificationResult;
  readinessChecks: IntegrationCheckItem[];
  readinessScore: number;
}

function buildIntegrationChecks(): IntegrationCheckItem[] {
  const hasDb = Boolean(process.env["SQL_HOST"] || process.env["DATABASE_URL"]);
  const hasEnc = isEncryptionConfigured();
  const hasStripe = Boolean(process.env["STRIPE_API_KEY"]);
  const hasMomo = Boolean(
    process.env["MTN_MOMO_COLLECTION_USER_ID"] &&
      process.env["MTN_MOMO_COLLECTION_API_KEY"] &&
      process.env["MTN_MOMO_SUBSCRIPTION_KEY"]
  );
  const kycStatus = getKycProviderStatus();
  const hasSmtp = Boolean(process.env["SMTP_HOST"] && process.env["SMTP_USER"]);
  const hasSms = Boolean(process.env["TWILIO_ACCOUNT_SID"] || process.env["SMS_PROVIDER_API_KEY"]);
  const hasRedis = Boolean(process.env["REDIS_URL"]);
  const hasKafka = Boolean(process.env["KAFKA_BROKERS"]);

  return [
    {
      id: "database",
      label: "Cloud SQL PostgreSQL",
      category: "core",
      status: hasDb ? "configured" : "missing",
      detail: hasDb ? "Primary relational ledger connected." : "Set SQL_HOST or DATABASE_URL.",
    },
    {
      id: "encryption",
      label: "AES-256-GCM Vault Key",
      category: "security",
      status: hasEnc ? "configured" : "missing",
      detail: hasEnc
        ? "Encrypted KYC vault, TOTP MFA secrets, and signed audit anchors enabled."
        : "Set ENCRYPTION_KEY (32+ bytes / 64 hex chars) to unlock encrypted vault & signed anchors.",
    },
    {
      id: "stripe",
      label: "Card Processor (Stripe)",
      category: "rails",
      status: hasStripe ? "configured" : "fallback",
      detail: hasStripe
        ? "Live card rail credentials present."
        : "Running in internal sandbox card mode until STRIPE_API_KEY is set.",
    },
    {
      id: "momo",
      label: "Mobile Money (MTN MoMo)",
      category: "rails",
      status: hasMomo ? "configured" : "fallback",
      detail: hasMomo
        ? "Live MoMo collection credentials present."
        : "Running in internal sandbox MoMo mode until MTN MoMo keys are set.",
    },
    {
      id: "kyc",
      label: "Automated KYC / Sanctions Vendor",
      category: "compliance",
      status: kycStatus.activeMode === "external_provider" ? "configured" : "fallback",
      detail:
        kycStatus.activeMode === "external_provider" && kycStatus.configuredProvider
          ? `Connected to ${kycStatus.configuredProvider}.`
          : "Using manual review queue & internal blind-hash watchlist screening.",
    },
    {
      id: "email",
      label: "Transactional Email (SMTP)",
      category: "messaging",
      status: hasSmtp ? "configured" : "missing",
      detail: hasSmtp ? "SMTP server configured." : "Set SMTP_HOST and SMTP_USER for live email delivery.",
    },
    {
      id: "sms",
      label: "SMS / OTP Delivery",
      category: "messaging",
      status: hasSms ? "configured" : "missing",
      detail: hasSms ? "SMS provider credentials present." : "Set TWILIO_ACCOUNT_SID or SMS_PROVIDER_API_KEY.",
    },
    {
      id: "redis",
      label: "Distributed Rate Limit / Retry (Redis)",
      category: "infra",
      status: hasRedis ? "configured" : "fallback",
      detail: hasRedis
        ? "Redis URL configured for worker retries and distributed limits."
        : "Single-instance in-memory limiter active; set REDIS_URL for multi-instance scale.",
    },
    {
      id: "kafka",
      label: "Event Streaming (Kafka)",
      category: "infra",
      status: hasKafka ? "configured" : "fallback",
      detail: hasKafka
        ? "Kafka brokers configured for worker fanout."
        : "Outbox events stored in Cloud SQL until KAFKA_BROKERS is connected.",
    },
  ];
}

export async function getOperationsOverview(merchantId: string): Promise<OperationsOverview> {
  const [merchantRow] = await db
    .select({ apiKeyMaxAgeDays: merchants.apiKeyMaxAgeDays })
    .from(merchants)
    .where(eq(merchants.id, merchantId))
    .limit(1);

  const maxAgeDays = merchantRow?.apiKeyMaxAgeDays ?? 90;
  const staleCutoff = new Date(Date.now() - maxAgeDays * 86_400_000);
  const thirtyDaysFromNow = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const [
    ledgerAgg,
    walletAgg,
    walletLedgerCounts,
    reconAgg,
    outboxAgg,
    webhookFailRow,
    pendingApprovalRow,
    openRiskRow,
    kycDocsRows,
    staleKeyRow,
    watchlistRow,
    auditChain,
  ] = await Promise.all([
    db
      .select({
        currency: ledgerEntries.currency,
        debitSum: sql<string>`coalesce(sum(${ledgerEntries.debitMinor}), 0)::text`,
        creditSum: sql<string>`coalesce(sum(${ledgerEntries.creditMinor}), 0)::text`,
        cnt: sql<number>`count(*)::int`,
      })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.merchantId, merchantId))
      .groupBy(ledgerEntries.currency),
    db
      .select({
        currency: wallets.currency,
        availSum: sql<string>`coalesce(sum(${wallets.availableMinor}), 0)::text`,
        pendingSum: sql<string>`coalesce(sum(${wallets.pendingMinor}), 0)::text`,
        reservedSum: sql<string>`coalesce(sum(${wallets.reservedMinor}), 0)::text`,
        cnt: sql<number>`count(*)::int`,
      })
      .from(wallets)
      .where(eq(wallets.merchantId, merchantId))
      .groupBy(wallets.currency),
    db
      .select({
        currency: walletLedgerEntries.currency,
        cnt: sql<number>`count(*)::int`,
      })
      .from(walletLedgerEntries)
      .where(eq(walletLedgerEntries.merchantId, merchantId))
      .groupBy(walletLedgerEntries.currency),
    db
      .select({
        status: reconciliationRecords.status,
        cnt: sql<number>`count(*)::int`,
      })
      .from(reconciliationRecords)
      .where(eq(reconciliationRecords.merchantId, merchantId))
      .groupBy(reconciliationRecords.status),
    db
      .select({
        status: outboxEvents.status,
        cnt: sql<number>`count(*)::int`,
      })
      .from(outboxEvents)
      .where(eq(outboxEvents.merchantId, merchantId))
      .groupBy(outboxEvents.status),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.merchantId, merchantId),
          sql`${webhookDeliveries.status} IN ('failed', 'dead')`
        )
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.merchantId, merchantId),
          eq(approvalRequests.status, "pending")
        )
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(fraudEvaluations)
      .where(
        and(
          eq(fraudEvaluations.merchantId, merchantId),
          eq(fraudEvaluations.decision, "review"),
          sql`${fraudEvaluations.resolvedAt} IS NULL`
        )
      ),
    db
      .select({
        expiryDate: identityDocuments.expiryDate,
        duplicateFlag: identityDocuments.duplicateFlag,
        watchlistFlag: identityDocuments.watchlistFlag,
        status: identityDocuments.status,
      })
      .from(identityDocuments)
      .where(eq(identityDocuments.merchantId, merchantId)),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.merchantId, merchantId),
          eq(apiKeys.status, "active"),
          sql`${apiKeys.createdAt} <= ${staleCutoff}`
        )
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(watchlistHashes)
      .where(eq(watchlistHashes.merchantId, merchantId)),
    verifyAuditChain(merchantId, 5000),
  ]);

  const paymentLedger: CurrencyLedgerProof[] = ledgerAgg.map((row) => {
    const debit = BigInt(row.debitSum ?? "0");
    const credit = BigInt(row.creditSum ?? "0");
    const diff = debit - credit;
    return {
      currency: row.currency,
      totalDebitMinor: debit.toString(),
      totalCreditMinor: credit.toString(),
      differenceMinor: diff.toString(),
      balanced: diff === 0n,
      postingCount: Number(row.cnt ?? 0),
    };
  });

  const walletLedgerCountMap = new Map(
    walletLedgerCounts.map((r) => [r.currency, Number(r.cnt ?? 0)])
  );
  const walletSummary: WalletCurrencyProof[] = walletAgg.map((row) => ({
    currency: row.currency,
    totalAvailableMinor: String(row.availSum ?? "0"),
    totalPendingMinor: String(row.pendingSum ?? "0"),
    totalReservedMinor: String(row.reservedSum ?? "0"),
    walletCount: Number(row.cnt ?? 0),
    ledgerEntryCount: walletLedgerCountMap.get(row.currency) ?? 0,
  }));

  const reconMap = new Map(reconAgg.map((r) => [r.status, Number(r.cnt ?? 0)]));
  const outboxMap = new Map(outboxAgg.map((r) => [r.status, Number(r.cnt ?? 0)]));

  const expiringKycDocs30d = kycDocsRows.filter(
    (d) =>
      d.status === "approved" &&
      Boolean(d.expiryDate) &&
      d.expiryDate! <= thirtyDaysFromNow
  ).length;
  const flaggedKycDocs = kycDocsRows.filter(
    (d) => d.duplicateFlag || d.watchlistFlag
  ).length;

  const readinessChecks = buildIntegrationChecks();
  const weighted = readinessChecks.reduce((acc, item) => {
    if (item.status === "configured") return acc + 1;
    if (item.status === "fallback") return acc + 0.5;
    return acc;
  }, 0);
  const readinessScore = Math.round((weighted / readinessChecks.length) * 100);

  return {
    generatedAt: new Date().toISOString(),
    ledgerProofs: {
      paymentLedger,
      walletSummary,
      allPaymentLedgersBalanced: paymentLedger.every((p) => p.balanced),
    },
    queues: {
      openReconciliations: reconMap.get("pending_evidence") ?? 0,
      mismatchedReconciliations: reconMap.get("mismatched") ?? 0,
      matchedReconciliations: reconMap.get("matched") ?? 0,
      pendingOutbox: outboxMap.get("pending") ?? 0,
      failedOutbox: outboxMap.get("failed") ?? 0,
      failedWebhooks: Number(webhookFailRow[0]?.cnt ?? 0),
      pendingApprovals: Number(pendingApprovalRow[0]?.cnt ?? 0),
      openRiskReviews: Number(openRiskRow[0]?.cnt ?? 0),
      expiringKycDocs30d,
      flaggedKycDocs,
      staleApiKeys: Number(staleKeyRow[0]?.cnt ?? 0),
      watchlistCount: Number(watchlistRow[0]?.cnt ?? 0),
    },
    auditChain,
    readinessChecks,
    readinessScore,
  };
}

export interface BatchReconciliationSummary {
  runId: string;
  ranAt: string;
  mode: "internal_ledger_check";
  totalChecked: number;
  matched: number;
  mismatched: number;
  skippedNoLedger: number;
  records: Array<{
    id: string;
    transactionId: string;
    currency: string;
    expectedAmountMinor: string;
    actualAmountMinor: string;
    expectedStatus: string;
    actualStatus: string;
    status: string;
    createdAt: string;
  }>;
}

export async function runInternalLedgerReconciliation(
  merchantId: string,
  limit = 50
): Promise<BatchReconciliationSummary> {
  const safeLimit = Math.min(100, Math.max(1, limit));
  const recentTxns = await db
    .select()
    .from(transactions)
    .where(eq(transactions.merchantId, merchantId))
    .orderBy(desc(transactions.createdAt))
    .limit(safeLimit);

  const runId = `recrun_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let matched = 0;
  let mismatched = 0;
  let skippedNoLedger = 0;
  const insertedRecords: BatchReconciliationSummary["records"] = [];

  for (const txn of recentTxns) {
    const postings = await db
      .select({
        debitMinor: ledgerEntries.debitMinor,
        creditMinor: ledgerEntries.creditMinor,
        currency: ledgerEntries.currency,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.merchantId, merchantId),
          eq(ledgerEntries.transactionId, txn.id)
        )
      );

    if (postings.length === 0) {
      if (txn.status === "failed" || txn.status === "pending" || txn.status === "declined") {
        skippedNoLedger += 1;
        continue;
      }
      // Captured/settled/refunded transaction missing ledger entries is a true discrepancy
      const recId = `rec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const [row] = await db
        .insert(reconciliationRecords)
        .values({
          id: recId,
          merchantId,
          transactionId: txn.id,
          expectedStatus: txn.status,
          actualStatus: "missing_ledger_posting",
          expectedAmountMinor: txn.amountMinor,
          actualAmountMinor: 0,
          expectedProviderRef: txn.providerReference,
          actualProviderRef: null,
          status: "mismatched",
          evidenceSource: `internal_ledger:${runId}`,
          evidenceReference: runId,
          currency: txn.currency,
          actualCurrency: txn.currency,
        })
        .returning();
      mismatched += 1;
      insertedRecords.push({
        id: row.id,
        transactionId: row.transactionId,
        currency: row.currency,
        expectedAmountMinor: String(row.expectedAmountMinor),
        actualAmountMinor: String(row.actualAmountMinor),
        expectedStatus: row.expectedStatus,
        actualStatus: row.actualStatus,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      });
      continue;
    }

    const totalDebit = postings.reduce((acc, p) => acc + BigInt(p.debitMinor), 0n);
    const totalCredit = postings.reduce((acc, p) => acc + BigInt(p.creditMinor), 0n);
    const currenciesMatch = postings.every((p) => p.currency === txn.currency);
    const isBalanced = totalDebit === totalCredit && totalDebit > 0n && currenciesMatch;
    const status = isBalanced ? "matched" : "mismatched";
    const actualAmount = Number(totalDebit);
    const actualStatus = isBalanced
      ? txn.status
      : currenciesMatch
        ? "unbalanced_ledger"
        : "currency_mismatch";

    const recId = `rec_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const [row] = await db
      .insert(reconciliationRecords)
      .values({
        id: recId,
        merchantId,
        transactionId: txn.id,
        expectedStatus: txn.status,
        actualStatus,
        expectedAmountMinor: txn.amountMinor,
        actualAmountMinor: actualAmount,
        expectedProviderRef: txn.providerReference,
        actualProviderRef: runId,
        status,
        evidenceSource: `internal_ledger:${runId}`,
        evidenceReference: runId,
        currency: txn.currency,
        actualCurrency: postings[0]?.currency ?? txn.currency,
      })
      .returning();

    if (isBalanced) matched += 1;
    else mismatched += 1;

    insertedRecords.push({
      id: row.id,
      transactionId: row.transactionId,
      currency: row.currency,
      expectedAmountMinor: String(row.expectedAmountMinor),
      actualAmountMinor: String(row.actualAmountMinor),
      expectedStatus: row.expectedStatus,
      actualStatus: row.actualStatus,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    });
  }

  return {
    runId,
    ranAt: new Date().toISOString(),
    mode: "internal_ledger_check",
    totalChecked: matched + mismatched,
    matched,
    mismatched,
    skippedNoLedger,
    records: insertedRecords,
  };
}

export async function buildSignedAuditAnchor(merchantId: string, actorEmail: string) {
  const verification = await verifyAuditChain(merchantId, 5000);
  const generatedAt = new Date().toISOString();
  const payload = {
    schema: "smartpay.audit_anchor.v1",
    merchantId,
    generatedAt,
    generatedBy: actorEmail,
    chainVerified: verification.verified,
    totalChecked: verification.totalChecked,
    legacyUnchainedCount: verification.legacyUnchainedCount,
    latestSeq: verification.latestSeq,
    latestHash: verification.latestHash,
    firstBrokenSeq: verification.firstBrokenSeq,
  };

  const canonical = JSON.stringify(payload);
  const digestSha256 = sha256Hex(canonical);
  const rawKey = (process.env["ENCRYPTION_KEY"] || process.env["ERA_ENCRYPTION_KEY"] || "").trim();

  if (rawKey.length >= 32) {
    const signature = crypto
      .createHmac("sha256", rawKey)
      .update(canonical)
      .digest("hex");
    return {
      ...payload,
      digestSha256,
      signatureAlgorithm: "HMAC-SHA256",
      signature,
      signed: true,
    };
  }

  return {
    ...payload,
    digestSha256,
    signatureAlgorithm: "SHA-256-UNSIGNED",
    signature: null,
    signed: false,
  };
}
