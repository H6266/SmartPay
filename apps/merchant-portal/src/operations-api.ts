import { getActiveMerchantId } from "./api";
import { getFirebaseIdToken } from "./lib/firebase";

async function opsFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const token = await getFirebaseIdToken();
  const merchantId = getActiveMerchantId();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (merchantId) headers.set("X-Merchant-Id", merchantId);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, { ...init, headers, credentials: "include" });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text || "Request failed" };
  }
  if (!res.ok) {
    const err = json as { message?: string; error?: string };
    throw new Error(err.message || err.error || `Request failed (${res.status})`);
  }
  return json as T;
}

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
  category: string;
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
  auditChain: {
    verified: boolean;
    totalChecked: number;
    legacyUnchainedCount: number;
    latestSeq: number | null;
    latestHash: string | null;
    firstBrokenSeq: number | null;
  };
  readinessChecks: IntegrationCheckItem[];
  readinessScore: number;
}

export interface ReconciliationItem {
  id: string;
  transactionId: string;
  expectedStatus: string;
  actualStatus: string;
  expectedAmountMinor: string;
  actualAmountMinor: string;
  status: string;
  evidenceSource: string;
  currency: string;
  createdAt: string;
}

export interface BatchReconciliationResponse {
  runId: string;
  ranAt: string;
  mode: string;
  totalChecked: number;
  matched: number;
  mismatched: number;
  skippedNoLedger: number;
}

export interface OutboxEventItem {
  id: string;
  topic: string;
  status: string;
  attempts: number;
  payloadPreview: string;
  createdAt: string;
}

export interface WebhookDeadLetterItem {
  id: string;
  endpointId: string;
  endpointUrl: string;
  eventType: string;
  status: string;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
}

export interface WatchlistEntryItem {
  id: string;
  label: string;
  reason: string;
  hashPreview: string;
  addedByEmail: string;
  createdAt: string;
}

export interface ComplianceScreenResult {
  screenedAt: string;
  decision: "clear" | "review" | "blocked";
  hitCount: number;
  hits: Array<{
    source: string;
    severity: "high" | "medium";
    detail: string;
    referenceId: string;
  }>;
}

export interface AuditAnchorBundle {
  schema: string;
  merchantId: string;
  generatedAt: string;
  generatedBy: string;
  chainVerified: boolean;
  totalChecked: number;
  legacyUnchainedCount: number;
  latestSeq: number | null;
  latestHash: string | null;
  firstBrokenSeq: number | null;
  digestSha256: string;
  signatureAlgorithm: string;
  signature: string | null;
  signed: boolean;
}

export const operationsPortalApi = {
  getOverview: () => opsFetch<OperationsOverview>("/api/operations/overview"),
  getReconciliations: (status?: string) =>
    opsFetch<{ records: ReconciliationItem[] }>(
      status && status !== "all"
        ? `/api/operations/reconciliation?status=${encodeURIComponent(status)}`
        : "/api/operations/reconciliation"
    ),
  runReconciliation: (limit = 50) =>
    opsFetch<BatchReconciliationResponse>("/api/operations/reconcile/run", {
      method: "POST",
      body: JSON.stringify({ limit }),
    }),
  getOutbox: () => opsFetch<{ events: OutboxEventItem[] }>("/api/operations/outbox"),
  replayOutbox: (id: string) =>
    opsFetch(`/api/operations/outbox/${encodeURIComponent(id)}/replay`, { method: "POST" }),
  getWebhookDeadLetters: () =>
    opsFetch<{ deliveries: WebhookDeadLetterItem[] }>("/api/operations/webhooks/dead-letters"),
  replayWebhook: (id: string) =>
    opsFetch(`/api/operations/webhooks/${encodeURIComponent(id)}/replay`, { method: "POST" }),
  getWatchlist: () =>
    opsFetch<{ entries: WatchlistEntryItem[] }>("/api/identity/watchlist"),
  addWatchlist: (payload: {
    issuingCountry: string;
    documentNumber: string;
    label: string;
    reason: string;
  }) =>
    opsFetch<{ entry: WatchlistEntryItem | null }>("/api/identity/watchlist", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  removeWatchlist: (id: string) =>
    opsFetch<void>(`/api/identity/watchlist/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  screenCompliance: (payload: {
    issuingCountry?: string;
    documentNumber?: string;
    email?: string;
    country?: string;
  }) =>
    opsFetch<ComplianceScreenResult>("/api/compliance/screen", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  generateAuditAnchor: () =>
    opsFetch<{ anchor: AuditAnchorBundle }>("/api/operations/audit-anchor", {
      method: "POST",
    }),
};
