import crypto from "node:crypto";
import { and, asc, desc, eq, gte, lte, or, sql, ilike } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  apiAuditEvents,
  approvalRequests,
  fraudEvaluations,
  identityDocuments,
  ledgerEntries,
  loginSecurityEvents,
  transactions,
  userDeviceSessions,
  walletBeneficiaries,
  walletTransfers,
} from "../db/schema.ts";
import { redactSensitiveValue, sha256Hex } from "./crypto-vault.ts";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const GENESIS_HASH = "0".repeat(64);

export interface AuditEventInput {
  merchantId: string;
  correlationId?: string | null;
  actorUid?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  actorIp?: string | null;
  userAgent?: string | null;
  sessionId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  summary: string;
  beforeState?: unknown;
  afterState?: unknown;
  metadata?: Record<string, unknown>;
}

function canonicalAuditPayload(fields: {
  merchantId: string;
  seq: number;
  prevHash: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  actorUid: string | null;
  actorEmail: string | null;
  actorIp: string | null;
  correlationId: string | null;
  summary: string;
  beforeStateJson: string | null;
  afterStateJson: string | null;
  metadataJson: string;
}): string {
  return JSON.stringify([
    fields.merchantId,
    fields.seq,
    fields.prevHash,
    fields.action,
    fields.resourceType,
    fields.resourceId ?? "",
    fields.actorUid ?? "",
    fields.actorEmail ?? "",
    fields.actorIp ?? "",
    fields.correlationId ?? "",
    fields.summary,
    fields.beforeStateJson ?? "",
    fields.afterStateJson ?? "",
    fields.metadataJson,
  ]);
}

function hashKeyToBigInt(merchantId: string): bigint {
  const hex = sha256Hex(`smartpay:audit-lock:${merchantId}`).slice(0, 15);
  return BigInt(`0x${hex}`);
}

export async function appendAuditEventInTx(
  tx: DbTx,
  input: AuditEventInput
): Promise<typeof apiAuditEvents.$inferSelect> {
  // Serialize chain writes per merchant scope so seq and prevHash never fork under concurrency.
  const lockId = hashKeyToBigInt(input.merchantId);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockId})`);

  const [latest] = await tx
    .select({ seq: apiAuditEvents.seq, eventHash: apiAuditEvents.eventHash })
    .from(apiAuditEvents)
    .where(
      and(
        eq(apiAuditEvents.merchantId, input.merchantId),
        sql`${apiAuditEvents.seq} IS NOT NULL`
      )
    )
    .orderBy(desc(apiAuditEvents.seq))
    .limit(1);

  const nextSeq = (latest?.seq ?? 0) + 1;
  const prevHash = latest?.eventHash ?? GENESIS_HASH;
  const beforeStateJson =
    input.beforeState !== undefined
      ? JSON.stringify(redactSensitiveValue(input.beforeState))
      : null;
  const afterStateJson =
    input.afterState !== undefined
      ? JSON.stringify(redactSensitiveValue(input.afterState))
      : null;
  const metadataJson = JSON.stringify(redactSensitiveValue(input.metadata ?? {}));
  const correlationId = input.correlationId?.trim() || `cor_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

  const eventHash = sha256Hex(
    canonicalAuditPayload({
      merchantId: input.merchantId,
      seq: nextSeq,
      prevHash,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      actorUid: input.actorUid ?? null,
      actorEmail: input.actorEmail ?? null,
      actorIp: input.actorIp ?? null,
      correlationId,
      summary: input.summary,
      beforeStateJson,
      afterStateJson,
      metadataJson,
    })
  );

  const [inserted] = await tx
    .insert(apiAuditEvents)
    .values({
      id: `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      merchantId: input.merchantId,
      seq: nextSeq,
      correlationId,
      actorUid: input.actorUid ?? null,
      actorEmail: input.actorEmail ?? null,
      actorRole: input.actorRole ?? null,
      actorIp: input.actorIp ?? null,
      userAgent: input.userAgent?.slice(0, 240) ?? null,
      sessionId: input.sessionId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      summary: input.summary,
      beforeStateJson,
      afterStateJson,
      metadataJson,
      prevHash,
      eventHash,
    })
    .returning();

  return inserted;
}

export async function appendAuditEvent(
  input: AuditEventInput
): Promise<typeof apiAuditEvents.$inferSelect> {
  return db.transaction((tx) => appendAuditEventInTx(tx, input));
}

export interface ChainVerificationResult {
  verified: boolean;
  totalChecked: number;
  legacyUnchainedCount: number;
  latestSeq: number | null;
  latestHash: string | null;
  firstBrokenSeq: number | null;
  firstBrokenId: string | null;
  checkedAt: string;
}

export async function verifyAuditChain(
  merchantId: string,
  maxRows = 5000
): Promise<ChainVerificationResult> {
  const [legacyCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apiAuditEvents)
    .where(and(eq(apiAuditEvents.merchantId, merchantId), sql`${apiAuditEvents.seq} IS NULL`));

  const rows = await db
    .select()
    .from(apiAuditEvents)
    .where(and(eq(apiAuditEvents.merchantId, merchantId), sql`${apiAuditEvents.seq} IS NOT NULL`))
    .orderBy(asc(apiAuditEvents.seq))
    .limit(maxRows);

  let expectedPrevHash = GENESIS_HASH;
  let expectedSeq = 1;
  let latestHash: string | null = null;
  let latestSeq: number | null = null;

  for (const row of rows) {
    if (row.seq !== expectedSeq || row.prevHash !== expectedPrevHash) {
      return {
        verified: false,
        totalChecked: rows.length,
        legacyUnchainedCount: Number(legacyCountRow?.count ?? 0),
        latestSeq: row.seq,
        latestHash: row.eventHash,
        firstBrokenSeq: row.seq ?? expectedSeq,
        firstBrokenId: row.id,
        checkedAt: new Date().toISOString(),
      };
    }

    const recomputed = sha256Hex(
      canonicalAuditPayload({
        merchantId: row.merchantId,
        seq: row.seq,
        prevHash: row.prevHash ?? "",
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId ?? null,
        actorUid: row.actorUid ?? null,
        actorEmail: row.actorEmail ?? null,
        actorIp: row.actorIp ?? null,
        correlationId: row.correlationId ?? null,
        summary: row.summary,
        beforeStateJson: row.beforeStateJson ?? null,
        afterStateJson: row.afterStateJson ?? null,
        metadataJson: row.metadataJson,
      })
    );

    if (recomputed !== row.eventHash) {
      return {
        verified: false,
        totalChecked: rows.length,
        legacyUnchainedCount: Number(legacyCountRow?.count ?? 0),
        latestSeq: row.seq,
        latestHash: row.eventHash,
        firstBrokenSeq: row.seq,
        firstBrokenId: row.id,
        checkedAt: new Date().toISOString(),
      };
    }

    expectedPrevHash = row.eventHash;
    latestHash = row.eventHash;
    latestSeq = row.seq;
    expectedSeq += 1;
  }

  return {
    verified: true,
    totalChecked: rows.length,
    legacyUnchainedCount: Number(legacyCountRow?.count ?? 0),
    latestSeq,
    latestHash,
    firstBrokenSeq: null,
    firstBrokenId: null,
    checkedAt: new Date().toISOString(),
  };
}

export interface TimelineEntry {
  id: string;
  category:
    | "audit"
    | "auth"
    | "session"
    | "identity"
    | "transaction"
    | "transfer"
    | "approval"
    | "risk"
    | "beneficiary"
    | "ledger";
  title: string;
  summary: string;
  actor: string | null;
  actorIp: string | null;
  correlationId: string | null;
  referenceId: string | null;
  status: string;
  hashPreview: string | null;
  timestamp: string;
  details: Record<string, unknown>;
}

export async function buildTraceTimeline(params: {
  merchantId: string;
  query?: string;
  from?: string;
  to?: string;
  limit?: number;
}): Promise<{ entries: TimelineEntry[]; query: string }> {
  const q = (params.query ?? "").trim();
  const likeQ = q ? `%${q}%` : null;
  const maxPerTable = Math.min(40, Math.max(10, params.limit ?? 30));
  const fromDate = params.from && !Number.isNaN(Date.parse(params.from)) ? new Date(params.from) : null;
  const toDate = params.to && !Number.isNaN(Date.parse(params.to)) ? new Date(params.to) : null;

  const dateCond = <T extends { createdAt: unknown }>(col: Parameters<typeof gte>[0]) => {
    const conds = [];
    if (fromDate) conds.push(gte(col, fromDate));
    if (toDate) conds.push(lte(col, toDate));
    return conds;
  };

  const [
    auditRows,
    loginRows,
    sessionRows,
    docRows,
    txnRows,
    wtrRows,
    aprRows,
    fraudRows,
    benRows,
    ledgerRows,
  ] = await Promise.all([
    db
      .select()
      .from(apiAuditEvents)
      .where(
        and(
          eq(apiAuditEvents.merchantId, params.merchantId),
          ...dateCond(apiAuditEvents.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(apiAuditEvents.actorEmail, likeQ),
                  ilike(apiAuditEvents.actorUid, likeQ),
                  ilike(apiAuditEvents.actorIp, likeQ),
                  ilike(apiAuditEvents.correlationId, likeQ),
                  ilike(apiAuditEvents.resourceId, likeQ),
                  ilike(apiAuditEvents.action, likeQ),
                  ilike(apiAuditEvents.summary, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(apiAuditEvents.createdAt))
      .limit(maxPerTable),
    db
      .select()
      .from(loginSecurityEvents)
      .where(
        and(
          eq(loginSecurityEvents.merchantId, params.merchantId),
          ...dateCond(loginSecurityEvents.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(loginSecurityEvents.email, likeQ),
                  ilike(loginSecurityEvents.ipAddress, likeQ),
                  ilike(loginSecurityEvents.correlationId, likeQ),
                  ilike(loginSecurityEvents.sessionId, likeQ),
                  ilike(loginSecurityEvents.event, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(loginSecurityEvents.createdAt))
      .limit(maxPerTable),
    db
      .select()
      .from(userDeviceSessions)
      .where(
        and(
          eq(userDeviceSessions.merchantId, params.merchantId),
          ...dateCond(userDeviceSessions.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(userDeviceSessions.id, likeQ),
                  ilike(userDeviceSessions.ipAddress, likeQ),
                  ilike(userDeviceSessions.deviceLabel, likeQ),
                  ilike(userDeviceSessions.deviceFingerprint, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(userDeviceSessions.createdAt))
      .limit(15),
    db
      .select()
      .from(identityDocuments)
      .where(
        and(
          eq(identityDocuments.merchantId, params.merchantId),
          ...dateCond(identityDocuments.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(identityDocuments.id, likeQ),
                  ilike(identityDocuments.submittedByEmail, likeQ),
                  ilike(identityDocuments.maskedNumber, likeQ),
                  ilike(identityDocuments.documentType, likeQ),
                  ilike(identityDocuments.legalName, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(identityDocuments.createdAt))
      .limit(15),
    db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.merchantId, params.merchantId),
          ...dateCond(transactions.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(transactions.id, likeQ),
                  ilike(transactions.customerEmail, likeQ),
                  ilike(transactions.providerReference, likeQ),
                  ilike(transactions.description, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(transactions.createdAt))
      .limit(20),
    db
      .select()
      .from(walletTransfers)
      .where(
        and(
          eq(walletTransfers.merchantId, params.merchantId),
          ...dateCond(walletTransfers.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(walletTransfers.id, likeQ),
                  ilike(walletTransfers.createdByEmail, likeQ),
                  ilike(walletTransfers.destinationLabel, likeQ),
                  ilike(walletTransfers.journalId, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(walletTransfers.createdAt))
      .limit(20),
    db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.merchantId, params.merchantId),
          ...dateCond(approvalRequests.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(approvalRequests.id, likeQ),
                  ilike(approvalRequests.requestedByEmail, likeQ),
                  ilike(approvalRequests.actionType, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(approvalRequests.createdAt))
      .limit(15),
    db
      .select()
      .from(fraudEvaluations)
      .where(
        and(
          eq(fraudEvaluations.merchantId, params.merchantId),
          ...dateCond(fraudEvaluations.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(fraudEvaluations.id, likeQ),
                  ilike(fraudEvaluations.transactionId, likeQ),
                  ilike(fraudEvaluations.decision, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(fraudEvaluations.createdAt))
      .limit(15),
    db
      .select()
      .from(walletBeneficiaries)
      .where(
        and(
          eq(walletBeneficiaries.merchantId, params.merchantId),
          ...dateCond(walletBeneficiaries.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(walletBeneficiaries.id, likeQ),
                  ilike(walletBeneficiaries.label, likeQ),
                  ilike(walletBeneficiaries.accountNumber, likeQ),
                  ilike(walletBeneficiaries.addedByEmail, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(walletBeneficiaries.createdAt))
      .limit(10),
    db
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.merchantId, params.merchantId),
          ...dateCond(ledgerEntries.createdAt),
          ...(likeQ
            ? [
                or(
                  ilike(ledgerEntries.transactionId, likeQ),
                  ilike(ledgerEntries.postingReference, likeQ),
                  ilike(ledgerEntries.reference, likeQ)
                ),
              ]
            : [])
        )
      )
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(15),
  ]);

  const entries: TimelineEntry[] = [];

  for (const r of auditRows) {
    entries.push({
      id: r.id,
      category: "audit",
      title: r.action,
      summary: r.summary,
      actor: r.actorEmail ?? r.actorUid,
      actorIp: r.actorIp,
      correlationId: r.correlationId,
      referenceId: r.resourceId,
      status: r.eventHash ? "chained" : "legacy",
      hashPreview: r.eventHash ? r.eventHash.slice(0, 12) : null,
      timestamp: r.createdAt.toISOString(),
      details: {
        seq: r.seq,
        resourceType: r.resourceType,
        actorRole: r.actorRole,
        sessionId: r.sessionId,
      },
    });
  }

  for (const r of loginRows) {
    entries.push({
      id: r.id,
      category: "auth",
      title: r.event.replaceAll("_", " "),
      summary: `${r.outcome.toUpperCase()}${r.reasonCode ? ` · ${r.reasonCode.replaceAll("_", " ")}` : ""}`,
      actor: r.email,
      actorIp: r.ipAddress,
      correlationId: r.correlationId,
      referenceId: r.sessionId,
      status: r.outcome,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { userAgent: r.userAgent },
    });
  }

  for (const r of sessionRows) {
    entries.push({
      id: r.id,
      category: "session",
      title: r.revokedAt ? "Device session revoked" : "Device session opened",
      summary: `${r.deviceLabel} (${r.authProvider})`,
      actor: null,
      actorIp: r.ipAddress,
      correlationId: null,
      referenceId: r.id,
      status: r.revokedAt ? "revoked" : "active",
      hashPreview: r.deviceFingerprint.slice(0, 12),
      timestamp: r.createdAt.toISOString(),
      details: { lastSeenAt: r.lastSeenAt.toISOString(), revokeReason: r.revokeReason },
    });
  }

  for (const r of docRows) {
    entries.push({
      id: r.id,
      category: "identity",
      title: `KYC ${r.documentType.replaceAll("_", " ")} (${r.issuingCountry})`,
      summary: `${r.legalName} · ${r.maskedNumber}${r.duplicateFlag ? " · Duplicate alert" : ""}${r.watchlistFlag ? " · Watchlist alert" : ""}`,
      actor: r.submittedByEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.id,
      status: r.status,
      hashPreview: r.fileSha256 ? r.fileSha256.slice(0, 12) : r.blindHash.slice(0, 12),
      timestamp: r.createdAt.toISOString(),
      details: { expiryDate: r.expiryDate, reviewedByEmail: r.reviewedByEmail },
    });
  }

  for (const r of txnRows) {
    entries.push({
      id: r.id,
      category: "transaction",
      title: `Payment ${r.currency} ${r.amountMinor}`,
      summary: `${r.paymentMethod.replaceAll("_", " ")} via ${r.provider}${r.customerEmail ? ` · ${r.customerEmail}` : ""}`,
      actor: r.customerEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.id,
      status: r.status,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { fraudScore: r.fraudScore, fraudDecision: r.fraudDecision },
    });
  }

  for (const r of wtrRows) {
    entries.push({
      id: r.id,
      category: "transfer",
      title: `Transfer ${r.currency} ${r.amountMinor}`,
      summary: `${r.transferType.replaceAll("_", " ")} → ${r.destinationLabel}`,
      actor: r.createdByEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.journalId ?? r.id,
      status: r.status,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { rail: r.destinationRail, feeMinor: String(r.feeMinor) },
    });
  }

  for (const r of aprRows) {
    entries.push({
      id: r.id,
      category: "approval",
      title: `Approval ${r.actionType} (${r.currency} ${r.amountMinor})`,
      summary: r.reason || `Requires ${r.requiredApprovers} approver(s)`,
      actor: r.requestedByEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.id,
      status: r.status,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { requiredApprovers: r.requiredApprovers },
    });
  }

  for (const r of fraudRows) {
    entries.push({
      id: r.id,
      category: "risk",
      title: `Fraud evaluation (score ${r.score}/100)`,
      summary: `Decision: ${r.decision}${r.reviewerEmail ? ` · reviewed by ${r.reviewerEmail}` : ""}`,
      actor: r.reviewerEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.transactionId ?? r.id,
      status: r.decision,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { resolvedAt: r.resolvedAt?.toISOString() ?? null },
    });
  }

  for (const r of benRows) {
    entries.push({
      id: r.id,
      category: "beneficiary",
      title: `Beneficiary added: ${r.label}`,
      summary: `${r.provider} · ${r.currency} · Trust: ${r.trustStatus.replaceAll("_", " ")}`,
      actor: r.addedByEmail,
      actorIp: null,
      correlationId: null,
      referenceId: r.id,
      status: r.trustStatus,
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { country: r.country },
    });
  }

  for (const r of ledgerRows) {
    entries.push({
      id: r.id,
      category: "ledger",
      title: `Ledger ${r.account}`,
      summary: `${r.currency} debit ${r.debitMinor} / credit ${r.creditMinor} · ${r.reference}`,
      actor: null,
      actorIp: null,
      correlationId: null,
      referenceId: r.transactionId ?? r.postingReference,
      status: "posted",
      hashPreview: null,
      timestamp: r.createdAt.toISOString(),
      details: { postingReference: r.postingReference },
    });
  }

  entries.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { entries: entries.slice(0, 150), query: q };
}
