import { getActiveMerchantId } from "./api";
import { getFirebaseIdToken } from "./lib/firebase";

export type KycTier = "unverified" | "basic" | "verified_id" | "full_business";
export type KycDocumentType =
  | "national_id"
  | "passport"
  | "drivers_license"
  | "business_registration"
  | "tax_id";

export interface KycTierLimits {
  tier: KycTier;
  label: string;
  description: string;
  currency: string;
  perTransactionMinor: number;
  dailyOutboundMinor: number;
  stepUpThresholdMinor: number;
}

export interface KycDocumentRecord {
  id: string;
  documentType: KycDocumentType;
  documentLabel: string;
  issuingCountry: string;
  legalName: string;
  maskedNumber: string;
  expiryDate: string | null;
  isExpired: boolean;
  expiresSoon: boolean;
  fileName: string | null;
  fileMimeType: string | null;
  fileSizeBytes: number | null;
  fileSha256: string | null;
  status: string;
  duplicateFlag: boolean;
  watchlistFlag: boolean;
  reviewReason: string | null;
  reviewedByEmail: string | null;
  submittedByEmail: string;
  reviewedAt: string | null;
  createdAt: string;
}

export interface KycProviderStatus {
  activeMode: "manual_review" | "external_provider";
  configuredProvider: string | null;
  liveGovernmentDbLookup: boolean;
  adapters: Array<{
    id: string;
    name: string;
    configured: boolean;
    regions: string;
    requiredEnvVars: string[];
  }>;
}

export interface IdentityStatusResponse {
  profile: {
    id: string;
    tier: KycTier;
    status: string;
    providerMode: string;
    legalEntityName: string;
    decisionNotes: string | null;
    reviewerEmail: string | null;
    submittedAt: string | null;
    reviewedAt: string | null;
  };
  limits: Record<string, KycTierLimits>;
  tiers: Array<{
    id: KycTier;
    label: string;
    description: string;
    perTransactionUsdMinor: number;
    dailyOutboundUsdMinor: number;
    stepUpThresholdUsdMinor: number;
  }>;
  provider: KycProviderStatus;
  encryptionConfigured: boolean;
  documents: KycDocumentRecord[];
  canReview: boolean;
}

export interface SecurityOverviewResponse {
  mfaEnabled: boolean;
  verifiedMfaCount: number;
  remainingRecoveryCodes: number;
  activeSessionCount: number;
  currentSessionId: string;
  currentIp: string;
  ipAllowlistCount: number;
  activeApiKeyCount: number;
  staleApiKeyCount: number;
  encryptionConfigured: boolean;
  kycTier: KycTier;
  kycProvider: KycProviderStatus;
  policies: {
    requireIndependentApproval: boolean;
    beneficiaryCoolingOffHours: number;
    apiKeyMaxAgeDays: number;
  };
}

export interface DeviceSessionRecord {
  id: string;
  merchantId: string;
  authProvider: string;
  deviceLabel: string;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
  lastSeenAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface MfaFactorRecord {
  id: string;
  methodType: "totp" | "webauthn";
  name: string;
  isVerified: boolean;
  isPrimary: boolean;
  lastUsedAt: string | null;
}

export interface LoginSecurityEventRecord {
  id: string;
  email: string;
  event: string;
  outcome: string;
  reasonCode: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  sessionId: string | null;
  correlationId: string | null;
  createdAt: string;
}

export interface IpAllowlistRecord {
  id: string;
  cidrOrIp: string;
  label: string;
  active: boolean;
  createdByEmail: string;
  createdAt: string;
}

export interface TraceTimelineEntry {
  id: string;
  category: string;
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

export interface ChainVerificationResponse {
  verified: boolean;
  totalChecked: number;
  legacyUnchainedCount: number;
  latestSeq: number | null;
  latestHash: string | null;
  firstBrokenSeq: number | null;
  firstBrokenId: string | null;
  checkedAt: string;
}

async function secRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getFirebaseIdToken();
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const merchantId = getActiveMerchantId();
  if (merchantId) headers.set("X-Merchant-Id", merchantId);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(path, { ...init, headers });
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!response.ok) {
    throw new Error(data.message || data.error || `Request failed (${response.status})`);
  }
  return data as T;
}

export const securityPortalApi = {
  // Identity & KYB
  getIdentityStatus: () => secRequest<IdentityStatusResponse>("/api/identity/status"),
  submitIdentityDocument: (body: {
    documentType: KycDocumentType;
    issuingCountry: string;
    legalName: string;
    documentNumber: string;
    expiryDate?: string;
    fileName?: string;
    fileMimeType?: string;
    fileSizeBytes?: number;
    fileSha256?: string;
  }) =>
    secRequest<{ document: KycDocumentRecord }>("/api/identity/documents", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getReviewQueue: (status = "all", documentType = "all") =>
    secRequest<{ queue: KycDocumentRecord[] }>(
      `/api/identity/review-queue?status=${encodeURIComponent(status)}&documentType=${encodeURIComponent(documentType)}`
    ),
  revealIdentityDocument: (docId: string, reason: string, stepUpToken: string) =>
    secRequest<{ documentId: string; maskedNumber: string; revealedNumber: string; revealedAt: string }>(
      `/api/identity/documents/${encodeURIComponent(docId)}/reveal`,
      {
        method: "POST",
        headers: { "X-Step-Up-Token": stepUpToken },
        body: JSON.stringify({ reason, stepUpToken }),
      }
    ),
  reviewIdentityDocument: (
    docId: string,
    body: { decision: "approved" | "additional_info_required" | "rejected" | "under_review"; targetTier?: "basic" | "verified_id" | "full_business"; reason: string }
  ) =>
    secRequest<{ document: KycDocumentRecord; appliedTier: KycTier | null }>(
      `/api/identity/documents/${encodeURIComponent(docId)}/review`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  getWatchlist: () =>
    secRequest<{ entries: Array<{ id: string; label: string; reason: string; hashPreview: string; addedByEmail: string; createdAt: string }> }>(
      "/api/identity/watchlist"
    ),
  addWatchlistEntry: (body: { issuingCountry: string; documentNumber: string; label: string; reason: string }) =>
    secRequest("/api/identity/watchlist", { method: "POST", body: JSON.stringify(body) }),

  // Security Center
  getOverview: () => secRequest<SecurityOverviewResponse>("/api/security/overview"),
  getMfaMethods: () => secRequest<{ methods: MfaFactorRecord[] }>("/api/security/mfa/methods"),
  enrollTotp: (name = "Authenticator app") =>
    secRequest<{ methodId: string; secret: string; provisioningUri: string }>(
      "/api/security/mfa/totp/enroll",
      { method: "POST", body: JSON.stringify({ name }) }
    ),
  verifyTotp: (methodId: string, code: string) =>
    secRequest<{ verified: boolean }>("/api/security/mfa/totp/verify", {
      method: "POST",
      body: JSON.stringify({ methodId, code }),
    }),
  createRecoveryCodes: (code: string) =>
    secRequest<{ codes: string[]; message: string }>("/api/security/mfa/recovery-codes", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  removeMfaMethod: (id: string, code: string) =>
    secRequest<void>(`/api/security/mfa/methods/${encodeURIComponent(id)}?code=${encodeURIComponent(code)}`, {
      method: "DELETE",
    }),
  verifyStepUp: (body: { actionType: string; targetId?: string | null; code?: string; confirmPhrase?: string }) =>
    secRequest<{ proofToken: string; expiresAt: string; verificationMethod: string; mfaEnrolled: boolean }>(
      "/api/security/step-up/verify",
      { method: "POST", body: JSON.stringify(body) }
    ),
  getSessions: () => secRequest<{ sessions: DeviceSessionRecord[] }>("/api/security/sessions"),
  revokeSession: (id: string) =>
    secRequest<{ revoked: boolean; wasCurrent: boolean }>(
      `/api/security/sessions/${encodeURIComponent(id)}/revoke`,
      { method: "POST" }
    ),
  revokeOtherSessions: () =>
    secRequest<{ revokedCount: number }>("/api/security/sessions/revoke-others", { method: "POST" }),
  getLoginHistory: () => secRequest<{ events: LoginSecurityEventRecord[] }>("/api/security/login-history"),
  getIpAllowlist: () => secRequest<{ currentIp: string; entries: IpAllowlistRecord[] }>("/api/security/ip-allowlist"),
  addIpAllowlist: (cidrOrIp: string, label: string) =>
    secRequest<{ entry: IpAllowlistRecord }>("/api/security/ip-allowlist", {
      method: "POST",
      body: JSON.stringify({ cidrOrIp, label }),
    }),
  deleteIpAllowlist: (id: string) =>
    secRequest<void>(`/api/security/ip-allowlist/${encodeURIComponent(id)}`, { method: "DELETE" }),
  updatePolicies: (
    body: { requireIndependentApproval?: boolean; beneficiaryCoolingOffHours?: number; apiKeyMaxAgeDays?: number },
    stepUpToken?: string
  ) =>
    secRequest<{ policies: SecurityOverviewResponse["policies"] }>("/api/security/policies", {
      method: "PATCH",
      headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
      body: JSON.stringify({ ...body, stepUpToken }),
    }),

  // Traceability
  getTimeline: (params: { q?: string; from?: string; to?: string }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set("q", params.q);
    if (params.from) sp.set("from", params.from);
    if (params.to) sp.set("to", params.to);
    return secRequest<{ entries: TraceTimelineEntry[]; query: string }>(`/api/trace/timeline?${sp.toString()}`);
  },
  verifyChain: () =>
    secRequest<{ verification: ChainVerificationResponse }>("/api/trace/verify-chain", { method: "POST" }),
  downloadExport: async (format: "csv" | "json", q?: string) => {
    const token = await getFirebaseIdToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const merchantId = getActiveMerchantId();
    if (merchantId) headers.set("X-Merchant-Id", merchantId);
    const sp = new URLSearchParams({ format });
    if (q) sp.set("q", q);
    const res = await fetch(`/api/trace/export?${sp.toString()}`, { headers });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(err.message || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `smartpay-trace-${Date.now()}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
