import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { getFirebaseIdToken } from "./lib/firebase";

let activeMerchantId: string | null = null;

export function setActiveMerchantId(merchantId: string | null): void {
  activeMerchantId = merchantId;
}

export function getActiveMerchantId(): string | null {
  return activeMerchantId;
}

export interface MerchantMembership {
  merchantId: string;
  merchantName: string;
  role: "owner" | "admin" | "developer" | "finance" | "viewer" | "operator" | "auditor";
}

export interface PortalSession {
  user: {
    email: string;
    displayName: string;
  };
  onboardingRequired?: boolean;
  memberships: MerchantMembership[];
  selectedMerchantId: string;
  scopes: ApiScope[];
  csrfToken: string;
  environment: "sandbox" | "live" | "unknown";
}

export interface PortalAuthStatus {
  configured: boolean;
  sessionConfigured: boolean;
  providers: {
    google: boolean;
    apple: boolean;
    microsoft: boolean;
    custom: boolean;
  };
  missingConfiguration: {
    session: string[];
    providers: Record<PortalAuthProvider, string[]>;
  };
  invalidConfiguration: string[];
}

export type PortalAuthProvider = keyof PortalAuthStatus["providers"];
export type PortalAuthIntent = "login" | "signup";

export interface FirebaseAuthProviderStatus {
  id: "google.com" | "apple.com" | "microsoft.com" | "github.com";
  label: string;
  enabled: boolean;
  source: "firebase_config" | "env_flag" | "not_configured";
  consoleHint: string;
}

export interface FirebaseAuthProvidersResponse {
  projectId: string;
  authDomain: string;
  redirectHandlerUrl: string;
  recommendedDomains: string[];
  providers: FirebaseAuthProviderStatus[];
}

export interface PortalAuthActivityEvent {
  provider: PortalAuthProvider | "password";
  event:
    | "login_started"
    | "login_succeeded"
    | "login_denied"
    | "signup_requested"
    | "logout"
    | "identity_linked"
    | "identity_unlinked";
  outcome: "started" | "success" | "denied" | "pending";
  reason_code: string | null;
  request_id: string;
  created_at: string;
}

export interface PortalIdentity {
  provider: PortalAuthProvider | "password" | "other";
  linkedAt: string;
}

export interface AuthRegisterRequest {
  fullName: string;
  email: string;
  countryCode: string;
  password: string;
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
  testSignupAcknowledged?: true;
}

export interface AuthRegisterResponse {
  requiresOtp: boolean;
  email: string;
  expiresAt: string;
  message: string;
}

export interface AuthLoginRequest {
  email: string;
  password: string;
}

export interface AuthLoginResponse {
  requiresOtp: boolean;
  email: string;
  expiresAt: string;
  message: string;
}

export interface PortalOnboardingBusiness {
  legalName: string;
  tradingName?: string | null;
  country: string;
  businessType: "registered_company" | "sole_proprietor" | "freelancer" | "partnership" | "other";
  industry?: string | null;
  kybStatus: string;
  createdAt?: string;
}

export interface PortalOnboardingBusinessResponse {
  business: PortalOnboardingBusiness | null;
}

export interface AuthVerifyOtpRequest {
  email: string;
  otp: string;
  purpose: "login" | "signup" | "password_reset" | "email_change";
}

export interface AuthVerifyOtpResponse {
  requiresMfa?: boolean;
  emailVerified?: boolean;
  sessionCreated?: boolean;
  onboardingRequired?: boolean;
  user?: {
    id: string;
    email: string;
    displayName: string;
  };
  memberships?: MerchantMembership[];
  hasMembership?: boolean;
  selectedMerchantId?: string;
  message: string;
}

export interface AuthMfaLoginChallengeResponse {
  sessionCreated: boolean;
  onboardingRequired?: boolean;
  selectedMerchantId?: string | null;
  message: string;
}

export interface AuthVerifyEmailRequest {
  email: string;
  token: string;
}

export interface AuthVerifyEmailResponse {
  emailVerified: boolean;
  message: string;
}

export interface AuthResendOtpRequest {
  email: string;
  purpose: "login" | "signup" | "password_reset" | "email_change";
}

export interface AuthResendOtpResponse {
  requiresOtp: boolean;
  email: string;
  expiresAt: string;
  message: string;
}

export interface AuthPhoneVerifyRequest {
  phone: string;
  purpose: "login" | "signup" | "password_reset" | "phone_add";
}

export interface AuthPhoneVerifyResponse {
  requiresOtp: boolean;
  phone: string;
  expiresAt: string;
  message: string;
}

export interface AuthPhoneVerifyOtpRequest {
  phone: string;
  otp: string;
  purpose: "login" | "signup" | "password_reset" | "phone_add" | "phone_verify";
}

export interface AuthPhoneVerifyOtpResponse {
  phoneVerified: boolean;
  phone: string;
  message: string;
}

export interface AuthPhoneResendRequest {
  phone: string;
  purpose: "login" | "signup" | "password_reset" | "phone_add";
}

export interface AuthPhoneResendResponse {
  requiresOtp: boolean;
  phone: string;
  expiresAt: string;
  message: string;
}

export interface AuthPasswordResetRequest {
  email: string;
}

export interface AuthPasswordResetResponse {
  message: string;
}

export interface AuthPasswordResetConfirm {
  token: string;
  password: string;
}

export interface AuthPasswordResetConfirmResponse {
  message: string;
}

export interface AuthSessionRecord {
  id: string;
  merchantId: string;
  authProvider: string;
  expiresAt: string;
  createdAt: string;
  lastSeenAt: string;
  isCurrent: boolean;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuthSessionsResponse {
  sessions: AuthSessionRecord[];
}

export interface MfaMethod {
  id: string;
  methodType: "totp" | "webauthn" | "sms";
  name: string;
  isVerified: boolean;
  isPrimary: boolean;
  lastUsedAt: string | null;
}

export interface AuthMfaMethodsResponse {
  methods: MfaMethod[];
  primaryMethod: string | null;
}

export interface AuthMfaTotpEnrollRequest {
  name: string;
}

export interface AuthMfaTotpEnrollResponse {
  methodId: string;
  secret: string;
  provisioningUri: string;
  isPrimary: boolean;
  message: string;
}

export interface AuthMfaTotpVerifyRequest {
  methodId: string;
  code: string;
}

export interface AuthMfaTotpVerifyResponse {
  message: string;
}

export interface AuthMfaRecoveryCodesResponse {
  codes: string[];
  message: string;
}

export interface AuthMfaRemoveMethodResponse {
  message: string;
}

export interface BusinessProfile {
  id: string;
  merchantId: string;
  legalName: string;
  tradingName: string | null;
  country: string;
  businessType: string;
  industry: string | null;
  registrationNumber: string | null;
  taxIdentificationNumber: string | null;
  registeredAddressLine1: string | null;
  registeredAddressLine2: string | null;
  registeredAddressCity: string | null;
  registeredAddressState: string | null;
  registeredAddressPostalCode: string | null;
  registeredAddressCountry: string | null;
  operatingAddressLine1: string | null;
  operatingAddressLine2: string | null;
  operatingAddressCity: string | null;
  operatingAddressState: string | null;
  operatingAddressPostalCode: string | null;
  operatingAddressCountry: string | null;
  website: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  registrationDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KybApplication {
  id: string;
  merchantId: string;
  userId: string | null;
  status: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectionReason: string | null;
  additionalInfoRequestedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KybDocument {
  id: string;
  kybApplicationId: string;
  merchantId: string;
  documentType: string;
  documentName: string;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  status: string;
  reviewedBy: string | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Invitation {
  id: string;
  merchantId: string;
  invitedByUserId: string;
  invitedEmail: string;
  role: string;
  status: string;
  tokenHash: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingStatus {
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnrolled: boolean;
  businessProfileComplete: boolean;
  kybStatus: string | null;
  kybApplication: KybApplication | null;
  hasMembership: boolean;
  nextAction: string;
}

export type ApiScope =
  | "payments:write"
  | "payments:read"
  | "refunds:read"
  | "refunds:write"
  | "webhooks:write"
  | "webhooks:read"
  | "policies:write"
  | "policies:read"
  | "transfers:write"
  | "transfers:read"
  | "chargebacks:write"
  | "reconciliation:write"
  | "reconciliation:read"
  | "operations:read"
  | "operations:write"
  | "settlements:read"
  | "api_keys:read"
  | "api_keys:write"
  | "risk:read"
  | "risk:write"
  | "team:read"
  | "team:write"
  | "approvals:read"
  | "approvals:write"
  | "identity:read"
  | "identity:write"
  | "identity:review"
  | "trace:read"
  | "security:write";

export interface ApiKeyRecord {
  id: string;
  key_prefix: string;
  name: string;
  scopes: ApiScope[];
  status: "active" | "revoked" | "expired";
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface ApiKeyAuditEvent {
  id: string;
  api_key_id: string;
  actor_api_key_id: string | null;
  actor_user_id: string | null;
  action: "created" | "rotated" | "revoked";
  correlation_id: string | null;
  created_at: string;
}

export interface IssuedApiKey {
  id: string;
  key: string;
  prefix: string;
  name: string;
  scopes: ApiScope[];
  expiresAt: string | null;
}

export interface WebhookEndpoint {
  id: string;
  merchantId: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventType: string;
  payload: unknown;
  status: "pending" | "delivered" | "failed" | "dead";
  attempts: number;
  replayOfId: string | null;
  lastError: string | null;
  responseCode: number | null;
  responseBody: string | null;
  scheduledAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export type TransactionStatus =
  | "pending"
  | "authorized"
  | "captured"
  | "settled"
  | "failed"
  | "refunded"
  | "partially_refunded"
  | "chargebacked"
  | "cancelled";

export interface ReconciliationRecord {
  id: string;
  transactionId: string;
  expectedStatus: TransactionStatus | null;
  actualStatus: TransactionStatus | null;
  expectedAmount: number | null;
  actualAmount: number | null;
  expectedProviderRef?: string | null;
  actualProviderRef?: string | null;
  status: "pending_evidence" | "matched" | "mismatched" | "resolved" | "ignored";
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  evidenceSource?: string | null;
  evidenceReference?: string | null;
  evidenceIngestedAt?: string | null;
  currency?: string | null;
  actualCurrency?: string | null;
  reconciliationType?: string | null;
  createdAt: string;
}

export interface TransactionListItem {
  id: string;
  status: TransactionStatus;
  amountMinor: string;
  currency: string;
  paymentMethod: string;
  provider: string;
  providerReference: string | null;
  customerId: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  authorizedAt: string | null;
  capturedAt: string | null;
  settledAt: string | null;
  failureReason: string | null;
}

export type SupportedCurrency = "USD" | "EUR" | "GBP" | "NGN" | "GHS" | "KES" | "UGX" | "ZAR";
export type SupportedPaymentMethod =
  | "card"
  | "mobile_money"
  | "bank_transfer"
  | "digital_wallet"
  | "ussd"
  | "qr"
  | "tap"
  | "smartpay_wallet";

export interface PaymentSubProvider {
  id: string;
  label: string;
  region: string;
  feeBps: number;
  settlementHint: string;
}

export interface PaymentRailDefinition {
  id: SupportedPaymentMethod;
  label: string;
  shortLabel: string;
  description: string;
  supportsRecharge: boolean;
  supportsPayout: boolean;
  supportsCheckout: boolean;
  subProviders: PaymentSubProvider[];
  mode: "live" | "sandbox";
}

export interface WalletRecord {
  id: string;
  walletNumber: string;
  merchantId: string;
  ownerType: "merchant" | "customer";
  customerId: string | null;
  currency: SupportedCurrency;
  label: string;
  availableMinor: string;
  pendingMinor: string;
  reservedMinor: string;
  status: "active" | "frozen" | "closed";
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WalletLedgerEntry {
  id: string;
  walletId: string;
  journalId: string;
  entryType: string;
  direction: "credit" | "debit";
  amountMinor: string;
  balanceAfterMinor: string;
  currency: SupportedCurrency;
  counterparty: string;
  rail: string | null;
  subProvider: string | null;
  description: string;
  reference: string;
  actorEmail: string;
  createdAt: string;
}

export interface WalletHoldRecord {
  id: string;
  walletId: string;
  amountMinor: string;
  currency: SupportedCurrency;
  reason: string;
  status: "active" | "released" | "captured";
  createdAt: string;
}

export interface WalletRechargeRecord {
  id: string;
  walletId: string;
  amountMinor: string;
  feeMinor: string;
  netCreditedMinor: string;
  currency: SupportedCurrency;
  paymentMethod: SupportedPaymentMethod;
  subProvider: string;
  provider: string;
  mode: "live" | "sandbox";
  status: string;
  accountHint: string | null;
  externalReference: string | null;
  journalId: string | null;
  fraudScore: number | null;
  fraudDecision: string | null;
  createdByEmail: string;
  createdAt: string;
}

export interface WalletTransferRecord {
  id: string;
  merchantId: string;
  sourceWalletId: string;
  destinationWalletId: string | null;
  beneficiaryId: string | null;
  transferType: string;
  bulkBatchId: string | null;
  destinationLabel: string;
  destinationRail: string;
  destinationSubProvider: string | null;
  amountMinor: string;
  feeMinor: string;
  currency: SupportedCurrency;
  targetCurrency: SupportedCurrency | null;
  convertedAmountMinor: string | null;
  fxRateText: string | null;
  scheduleKind: "instant" | "scheduled" | "recurring";
  scheduledFor: string | null;
  recurrenceRule: string | null;
  memo: string;
  status: string;
  journalId: string | null;
  approvalRequestId: string | null;
  createdByEmail: string;
  createdAt: string;
  executedAt: string | null;
}

export interface WalletBeneficiaryRecord {
  id: string;
  label: string;
  beneficiaryType: "smartpay_wallet" | "bank_account" | "mobile_money";
  currency: SupportedCurrency;
  provider: string;
  accountNumber: string;
  routingCode: string | null;
  country: string;
  verified: boolean;
  trustStatus?: "cooling_off" | "trusted" | "blocked";
  trustedAt?: string | null;
  addedByEmail?: string | null;
  createdAt: string;
}

export interface WalletFxQuote {
  sourceCurrency: SupportedCurrency;
  targetCurrency: SupportedCurrency;
  sourceAmountMinor: string;
  rateText: string;
  feeMinor: string;
  targetAmountMinor: string;
}

export interface WalletFxRatesResponse {
  baseCurrency: SupportedCurrency;
  spreadBps: number;
  mode: "live" | "indicative";
  ratesPerUsd: Record<SupportedCurrency, number>;
  globalAccountPartnerConfigured: boolean;
  cardIssuingPartnerConfigured: boolean;
  updatedAt: string;
}

export interface WalletFxConversionRecord {
  id: string;
  sourceCurrency: SupportedCurrency;
  targetCurrency: SupportedCurrency;
  sourceAmountMinor: string;
  feeMinor: string;
  rateText: string;
  targetAmountMinor: string;
  journalId: string;
  actorEmail?: string;
  createdAt: string;
}

export interface WalletPaymentRequestRecord {
  id: string;
  recipientWalletId: string;
  token: string;
  title: string;
  description: string;
  amountMinor: string;
  currency: SupportedCurrency;
  status: "pending" | "paid" | "cancelled";
  paidByWalletId?: string | null;
  paidTransferId?: string | null;
  createdAt: string;
  paidAt?: string | null;
}

export interface LedgerEntryRecord {
  id: string;
  transactionId: string | null;
  account: string;
  debitMinor: string;
  creditMinor: string;
  currency: string;
  reference: string | null;
  postingReference: string | null;
  createdAt: string;
}

export interface MerchantBalanceRecord {
  currency: string;
  availableMinor: string;
  pendingMinor: string;
  reservedMinor: string;
  settledMinor: string;
  refundedMinor: string;
}

export interface PaymentLinkRecord {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  amountMinor: string | null;
  currency: SupportedCurrency;
  enabledMethods: SupportedPaymentMethod[];
  reusable: boolean;
  active: boolean;
  paymentCount: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface CheckoutSessionRecord {
  id: string;
  amountMinor: string;
  currency: SupportedCurrency;
  description: string;
  enabledMethods: SupportedPaymentMethod[];
  status: string;
  transactionId?: string | null;
  invoiceId?: string | null;
  expiresAt: string;
  completedAt?: string | null;
  createdAt?: string;
  checkoutPath?: string;
}

export interface PublicCheckoutSession {
  id: string;
  merchantName: string;
  environment: "sandbox" | "live";
  amountMinor: string;
  currency: SupportedCurrency;
  description: string;
  enabledMethods: SupportedPaymentMethod[];
  status: string;
  transactionId: string | null;
  customerEmail: string | null;
  expiresAt: string;
}

export interface PublicPaymentLink {
  id: string;
  slug: string;
  merchantName: string;
  environment: "sandbox" | "live";
  title: string;
  description: string | null;
  amountMinor: string | null;
  currency: SupportedCurrency;
  enabledMethods: SupportedPaymentMethod[];
  active: boolean;
  expired: boolean;
}

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  country: string;
  createdAt: string;
}

export interface InvoiceItemRecord {
  id: string;
  description: string;
  quantity: number;
  unitPriceMinor: string;
  lineTotalMinor: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  customerCountry?: string | null;
  currency: SupportedCurrency;
  dueDate: string;
  subtotalMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  status: "draft" | "open" | "paid" | "void";
  isOverdue?: boolean;
  checkoutSessionId: string | null;
  notes: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt?: string;
  items: InvoiceItemRecord[];
}

export interface InvoiceSummary {
  totalCount: number;
  draftCount: number;
  openCount: number;
  overdueCount: number;
  paidCount: number;
  voidCount: number;
  collectionRatePct: number;
  byCurrency: Array<{
    currency: string;
    openMinor: string;
    overdueMinor: string;
    paidMinor: string;
    draftMinor: string;
  }>;
}

export type FraudRuleType =
  | "amount_gt"
  | "amount_gte"
  | "country_blocked"
  | "email_blocked"
  | "velocity_1h_count"
  | "daily_volume_gt"
  | "daily_customer_volume_gt"
  | "new_email_high_amount"
  | "recent_failures_gt"
  | "rail_risk";

export interface FraudRuleRecord {
  id: string;
  name: string;
  description: string;
  ruleType: FraudRuleType;
  operator: string;
  valueText: string;
  currency: SupportedCurrency | null;
  weight: number;
  actionOverride: "approve" | "review" | "decline" | null;
  active: boolean;
  createdAt: string;
}

export interface FraudTriggeredRule {
  ruleId: string;
  name: string;
  ruleType: string;
  weight: number;
  actionOverride: "approve" | "review" | "decline" | null;
  reason: string;
}

export interface FraudSimulationResult {
  score: number;
  decision: "approve" | "review" | "decline";
  triggeredRules: FraudTriggeredRule[];
  velocity: {
    txnsLastHour: number;
    failuresLast30m: number;
    dailyVolumeMinor: number;
  };
}

export interface FraudEvaluationRecord {
  id: string;
  transactionId: string;
  score: number;
  decision: "approve" | "review" | "decline";
  triggeredRules: FraudTriggeredRule[];
  inputSnapshot: Record<string, unknown>;
  reviewerEmail: string | null;
  reviewerNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  role: MerchantMembership["role"];
  status: string;
  createdAt: string;
}

export interface TeamInvitationRecord {
  id: string;
  email: string;
  role: MerchantMembership["role"];
  status: string;
  invitedByEmail: string;
  expiresAt: string;
  createdAt: string;
}

export interface ApprovalPolicyRecord {
  id: string;
  actionType: "refund" | "transfer";
  currency: SupportedCurrency;
  thresholdMinor: string;
  requiredApprovers: number;
  active: boolean;
}

export interface ApprovalEntry {
  uid: string;
  email: string;
  role: string;
  decision: "approve" | "reject";
  comment: string;
  at: string;
}

export interface ApprovalRequestRecord {
  id: string;
  actionType: "refund" | "transfer";
  currency: SupportedCurrency;
  amountMinor: string;
  payload: Record<string, unknown>;
  requestedByEmail: string;
  requiredApprovers: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  approvals: ApprovalEntry[];
  resolvedAt: string | null;
  createdAt: string;
}

export interface PaymentInitiationResult {
  transactionId: string;
  status: TransactionStatus;
  amount: number;
  currency: SupportedCurrency;
  channel: string;
  provider: string;
  providerReference?: string;
  requiresRedirect: boolean;
  redirectUrl?: string;
  failureReason?: string;
}

export interface TransactionDetails extends TransactionListItem {
  merchantId: string;
  refundedAmountMinor: string;
  reservedRefundAmountMinor: string;
  refundableAmountMinor: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface TransactionListFilters {
  page?: number;
  limit?: number;
  status?: TransactionStatus;
  currency?: string;
  search?: string;
  from?: string;
  to?: string;
  minAmount?: number;
  maxAmount?: number;
}

export interface MerchantCurrencySummary {
  currency: string;
  transactionCount: number;
  pendingCount: number;
  pendingAmountMinor: string;
  failedCount: number;
  capturedCount: number;
  settledCount: number;
  refundedCount: number;
  capturedGrossMinor: string;
  refundedMinor: string;
  netCapturedMinor: string;
}

export interface RefundSummary {
  id: string;
  transactionId: string;
  status: "processing" | "completed" | "unknown" | "failed";
  currency: string;
  providerReference: string | null;
  amountMinor: string;
  lastError: string | null;
  createdAt: string;
  source: "refund_record" | "ledger_aggregate";
}

export interface RefundPolicy {
  id: string;
  merchantId: string;
  maxRefundPercentage: number;
  maxRefundAmount: number | null;
  allowPartialRefunds: boolean;
  refundWindowDays: number;
  createdAt: string;
  updatedAt: string;
}

export interface SettlementBatch {
  id: string;
  merchantId: string;
  currency: string;
  totalAmount?: number;
  totalAmountMinor: string;
  transactionCount: number;
  status: "open" | "settled" | "paid";
  settlementType: "t1" | "instant" | "split";
  scheduleAt: string;
  createdAt: string;
  paidAt?: string;
}

export interface TransferRecord {
  id: string;
  merchantId: string;
  sourceAccount: string;
  destinationAccount: string;
  amountMinor: string;
  currency: string;
  status: "pending" | "authorized" | "completed" | "failed" | "cancelled";
  provider: string | null;
  providerReference: string | null;
  description: string | null;
  metadata: unknown;
  idempotencyKey: string;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChargebackRecord {
  id: string;
  transactionId: string;
  merchantId: string;
  amountMinor: string;
  currency: string;
  reason: string;
  status: "pending" | "accepted" | "contested" | "won" | "lost" | "cancelled";
  provider: string | null;
  providerReference: string | null;
  evidence: unknown;
  evidenceSubmittedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  csrfToken?: string
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
  if (activeMerchantId && !headers.has("X-Merchant-Id")) {
    headers.set("X-Merchant-Id", activeMerchantId);
  }
  if (!path.startsWith("/api/public/") && !headers.has("Authorization")) {
    const idToken = await getFirebaseIdToken();
    if (idToken) {
      headers.set("Authorization", `Bearer ${idToken}`);
    }
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "include"
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | null = null;
    try {
      const body = (await response.json()) as { error?: string; message?: string };
      message = body.message ?? body.error ?? message;
      code = body.error ?? null;
    } catch {
      // The response body is optional; the HTTP status remains the source of truth.
    }
    throw new ApiError(message, response.status, code);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const portalApi = {
  getAuthStatus: () => request<PortalAuthStatus>("/auth/oidc/status"),
  getIdentities: async () =>
    (await request<{ identities: PortalIdentity[] }>("/auth/identities")).identities,
  startIdentityLink: (provider: Exclude<PortalAuthProvider, "custom">, csrfToken: string) =>
    request<{ authorizationUrl: string }>(
      `/auth/oidc/${encodeURIComponent(provider)}/link`,
      { method: "POST" },
      csrfToken
    ),
  unlinkIdentity: (provider: Exclude<PortalAuthProvider, "custom">, csrfToken: string) =>
    request<void>(
      `/auth/oidc/${encodeURIComponent(provider)}/link`,
      { method: "DELETE" },
      csrfToken
    ),
  getAuthActivity: async () =>
    (await request<{ events: PortalAuthActivityEvent[] }>("/auth/activity")).events,
  getAuthProviders: () => request<FirebaseAuthProvidersResponse>("/auth/providers"),
  getSession: () => request<PortalSession>("/auth/session"),
  getOnboardingBusiness: () =>
    request<PortalOnboardingBusinessResponse>("/v1/auth/onboarding/business"),
  submitOnboardingBusiness: (
    body: Omit<PortalOnboardingBusiness, "kybStatus" | "createdAt">,
    csrfToken: string
  ) => request<PortalOnboardingBusinessResponse & { access: "onboarding_only"; message: string }>(
    "/v1/auth/onboarding/business",
    { method: "POST", body: JSON.stringify(body) },
    csrfToken
  ),
  initiatePayment: (
    body: {
      idempotencyKey: string;
      merchantId: string;
      amount: number;
      currency: SupportedCurrency;
      paymentMethod: SupportedPaymentMethod;
      description?: string;
    },
    csrfToken: string
  ) => request<{ result: PaymentInitiationResult; fromCache: boolean }>(
    "/payments/initiate",
    { method: "POST", body: JSON.stringify(body) },
    csrfToken
  ),
  getMerchantSummary: async () =>
    (await request<{ currencies: MerchantCurrencySummary[] }>("/merchant/summary")).currencies,
  getTransactions: async (filters: TransactionListFilters = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== "") query.set(key, String(value));
    }
    return request<{ transactions: TransactionListItem[]; pagination: Pagination }>(
      `/payments${query.size ? `?${query.toString()}` : ""}`
    );
  },
  getTransaction: (id: string) =>
    request<TransactionDetails>(`/payments/${encodeURIComponent(id)}`),
  getRefunds: async (page = 1, limit = 25) =>
    request<{ refunds: RefundSummary[]; pagination: Pagination }>(
      `/refunds?page=${page}&limit=${limit}`
    ),
  getRefundPolicy: async () =>
    (await request<{ policy: RefundPolicy }>("/refund-policies")).policy,
  createRefundPolicy: async (
    body: {
      maxRefundPercentage: number;
      maxRefundAmount: number | null;
      allowPartialRefunds: boolean;
      refundWindowDays: number;
    },
    csrfToken: string
  ) =>
    (await request<{ policy: RefundPolicy }>(
      "/refund-policies",
      { method: "POST", body: JSON.stringify(body) },
      csrfToken
    )).policy,
  updateRefundPolicy: async (
    body: Partial<{
      maxRefundPercentage: number;
      maxRefundAmount: number | null;
      allowPartialRefunds: boolean;
      refundWindowDays: number;
    }>,
    csrfToken: string
  ) =>
    (await request<{ policy: RefundPolicy }>(
      "/refund-policies",
      { method: "PATCH", body: JSON.stringify(body) },
      csrfToken
    )).policy,
  getSettlements: async (limit = 50) =>
    (await request<{ settlements: SettlementBatch[] }>(`/settlements?limit=${limit}`)).settlements,
  getSettlement: async (id: string) =>
    (await request<{ settlement: SettlementBatch }>(`/settlements/${encodeURIComponent(id)}`)).settlement,
  getTransfers: async (limit = 50) =>
    (await request<{ transfers: TransferRecord[] }>(`/transfers?limit=${limit}`)).transfers,
  getTransfer: async (id: string) =>
    (await request<{ transfer: TransferRecord }>(`/transfers/${encodeURIComponent(id)}`)).transfer,
  createTransfer: async (
    body: {
      idempotencyKey: string;
      merchantId: string;
      sourceAccount: string;
      destinationAccount: string;
      amount: number;
      currency: string;
      description?: string;
    },
    csrfToken: string
  ) =>
    request<{ result: unknown; fromCache: boolean }>(
      "/transfers/create",
      { method: "POST", body: JSON.stringify(body) },
      csrfToken
    ),
  verifyTransfer: async (id: string, csrfToken: string) =>
    (await request<{ result: unknown }>(
      `/transfers/${encodeURIComponent(id)}/verify`,
      { method: "POST", body: "{}" },
      csrfToken
    )).result,
  getChargebacks: async (limit = 50) =>
    (await request<{ chargebacks: ChargebackRecord[] }>(`/chargebacks?limit=${limit}`)).chargebacks,
  getChargeback: async (id: string) =>
    (await request<{ chargeback: ChargebackRecord }>(`/chargebacks/${encodeURIComponent(id)}`)).chargeback,
  reconcileTransaction: async (
    transactionId: string,
    body: {
      expectedStatus: TransactionStatus;
      expectedAmount: number;
      expectedProviderRef?: string;
    },
    csrfToken: string
  ) =>
    (await request<{ record: ReconciliationRecord }>(
      `/reconciliation/${encodeURIComponent(transactionId)}`,
      { method: "POST", body: JSON.stringify(body) },
      csrfToken
    )).record,
  verifyProviderReconciliation: async (transactionId: string, csrfToken: string) =>
    (await request<{ record: ReconciliationRecord }>(
      `/reconciliation/${encodeURIComponent(transactionId)}/verify-provider`,
      { method: "POST", body: "{}" },
      csrfToken
    )).record,
  createChargeback: async (
    body: {
      transactionId: string;
      merchantId: string;
      amount: number;
      currency: string;
      reason: string;
      evidence?: Record<string, unknown>;
    },
    csrfToken: string
  ) =>
    request<{ result: { chargebackId: string; status: string } }>(
      "/chargebacks/create",
      { method: "POST", body: JSON.stringify(body) },
      csrfToken
    ),
  contestChargeback: async (id: string, evidence: Record<string, unknown>, csrfToken: string) =>
    request<{ result: unknown }>(
      `/chargebacks/${encodeURIComponent(id)}/contest`,
      { method: "POST", body: JSON.stringify({ evidence }) },
      csrfToken
    ),
  acceptChargeback: async (id: string, csrfToken: string) =>
    request<{ result: unknown }>(
      `/chargebacks/${encodeURIComponent(id)}/accept`,
      { method: "POST", body: "{}" },
      csrfToken
    ),
  resolveChargeback: async (id: string, won: boolean, csrfToken: string) =>
    request<{ result: unknown }>(
      `/chargebacks/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify({ won }) },
      csrfToken
    ),
  initiateRefund: (id: string, amount: number, idempotencyKey: string, csrfToken: string) =>
    request<{ result: { status: TransactionStatus }; refund: { id: string; status: string }; fromCache: boolean }>(
      `/payments/${encodeURIComponent(id)}/refund`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ amount })
      },
      csrfToken
    ),
  getApiKeys: async () => (await request<{ apiKeys: ApiKeyRecord[] }>("/api-keys")).apiKeys,
  getApiKeyAudit: async () => (await request<{ events: ApiKeyAuditEvent[] }>("/api-keys/audit")).events,
  createApiKey: async (
    body: { name: string; scopes: ApiScope[]; expiresInDays?: number },
    csrfToken: string,
    stepUpToken?: string
  ) =>
    (await request<{ apiKey: IssuedApiKey }>(
      "/api-keys",
      {
        method: "POST",
        headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
        body: JSON.stringify(body),
      },
      csrfToken
    )).apiKey,
  rotateApiKey: async (id: string, csrfToken: string, stepUpToken?: string) =>
    (await request<{ apiKey: IssuedApiKey }>(
      `/api-keys/${encodeURIComponent(id)}/rotate`,
      {
        method: "POST",
        headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
        body: JSON.stringify({}),
      },
      csrfToken
    )).apiKey,
  revokeApiKey: (id: string, csrfToken: string) =>
    request<void>(
      `/api-keys/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      csrfToken
    ),
  getWebhooks: async () =>
    (await request<{ endpoints: WebhookEndpoint[] }>("/webhooks")).endpoints,
  getWebhookDeliveries: async (endpointId: string) =>
    (await request<{ deliveries: WebhookDelivery[] }>(
      `/webhooks/${encodeURIComponent(endpointId)}/deliveries?limit=50`
    )).deliveries,
  createWebhook: async (
    body: { url: string; secret: string; events: string[] },
    csrfToken: string
  ) =>
    (await request<{ endpoint: WebhookEndpoint }>(
      "/webhooks",
      { method: "POST", body: JSON.stringify(body) },
      csrfToken
    )).endpoint,
  updateWebhook: async (
    id: string,
    body: Partial<Pick<WebhookEndpoint, "url" | "events" | "active">>,
    csrfToken: string
  ) =>
    (await request<{ endpoint: WebhookEndpoint }>(
      `/webhooks/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(body) },
      csrfToken
    )).endpoint,
  deleteWebhook: (id: string, csrfToken: string) =>
    request<void>(
      `/webhooks/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      csrfToken
    ),
  replayWebhook: async (id: string, csrfToken: string) =>
    (await request<{ delivery: WebhookDelivery }>(
      `/webhooks/deliveries/${encodeURIComponent(id)}/replay`,
      { method: "POST", body: JSON.stringify({}) },
      csrfToken
    )).delivery,
  logout: (csrfToken: string) =>
    request<void>("/auth/logout", { method: "POST" }, csrfToken),
  selectMerchant: (merchantId: string, csrfToken: string) =>
    request<{ selectedMerchantId: string }>(
      "/auth/merchant",
      { method: "POST", body: JSON.stringify({ merchantId }) },
      csrfToken
    ),
  register: (body: AuthRegisterRequest) =>
    request<AuthRegisterResponse>("/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  login: (body: AuthLoginRequest) =>
    request<AuthLoginResponse>("/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  verifyOtp: (body: AuthVerifyOtpRequest) =>
    request<AuthVerifyOtpResponse>("/v1/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  verifyEmail: (body: AuthVerifyEmailRequest) =>
    request<AuthVerifyEmailResponse>("/v1/auth/verify-email", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  resendOtp: (body: AuthResendOtpRequest) =>
    request<AuthResendOtpResponse>("/v1/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  passwordResetRequest: (body: AuthPasswordResetRequest) =>
    request<AuthPasswordResetResponse>("/v1/auth/password-reset-request", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  passwordResetConfirm: (body: AuthPasswordResetConfirm) =>
    request<AuthPasswordResetConfirmResponse>("/v1/auth/password-reset-confirm", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getSessions: () => request<AuthSessionsResponse>("/v1/auth/sessions"),
  revokeSession: (sessionId: string, csrfToken: string) =>
    request<void>(
      `/v1/auth/sessions/${encodeURIComponent(sessionId)}/revoke`,
      { method: "POST" },
      csrfToken
    ),
  revokeAllSessions: (csrfToken: string) =>
    request<void>("/v1/auth/sessions/revoke-all", { method: "POST" }, csrfToken),
  getMfaMethods: () => request<AuthMfaMethodsResponse>("/v1/auth/mfa/methods"),
  enrollMfaTotp: (body: AuthMfaTotpEnrollRequest, csrfToken: string) =>
    request<AuthMfaTotpEnrollResponse>("/v1/auth/mfa/totp/enroll", {
      method: "POST",
      body: JSON.stringify(body),
    }, csrfToken),
  verifyMfaTotp: (body: AuthMfaTotpVerifyRequest, csrfToken: string) =>
    request<AuthMfaTotpVerifyResponse>("/v1/auth/mfa/totp/verify", {
      method: "POST",
      body: JSON.stringify(body),
    }, csrfToken),
  createMfaRecoveryCodes: (code: string, csrfToken: string) =>
    request<AuthMfaRecoveryCodesResponse>("/v1/auth/mfa/recovery-codes", {
      method: "POST",
      body: JSON.stringify({ code }),
    }, csrfToken),
  getWebAuthnRegistrationOptions: (csrfToken: string) =>
    request<PublicKeyCredentialCreationOptionsJSON>("/v1/auth/mfa/webauthn/registration/options", {
      method: "POST",
      body: JSON.stringify({}),
    }, csrfToken),
  verifyWebAuthnRegistration: (
    name: string,
    response: RegistrationResponseJSON,
    csrfToken: string
  ) => request<{ methodId: string; isPrimary: boolean; verified: boolean; message: string }>(
    "/v1/auth/mfa/webauthn/registration/verify",
    { method: "POST", body: JSON.stringify({ name, response }) },
    csrfToken
  ),
  getWebAuthnLoginOptions: () =>
    request<PublicKeyCredentialRequestOptionsJSON>("/v1/auth/mfa/webauthn/login/options", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  verifyWebAuthnLogin: (response: AuthenticationResponseJSON) =>
    request<AuthMfaLoginChallengeResponse>("/v1/auth/mfa/webauthn/login/verify", {
      method: "POST",
      body: JSON.stringify({ response }),
    }),
  verifyMfaLoginChallenge: (code: string) =>
    request<AuthMfaLoginChallengeResponse>("/v1/auth/mfa/login-challenge", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  removeMfaMethod: (methodId: string, code: string | undefined, csrfToken: string) =>
    request<AuthMfaRemoveMethodResponse>(
      `/v1/auth/mfa/methods/${encodeURIComponent(methodId)}`,
      { method: "DELETE", body: JSON.stringify(code ? { code } : {}) },
      csrfToken
    ),
  phoneVerifyRequest: (body: AuthPhoneVerifyRequest) =>
    request<AuthPhoneVerifyResponse>("/v1/auth/phone/verify-request", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  phoneVerifyOtp: (body: AuthPhoneVerifyOtpRequest) =>
    request<AuthPhoneVerifyOtpResponse>("/v1/auth/phone/verify-otp", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  phoneResend: (body: AuthPhoneResendRequest) =>
    request<AuthPhoneResendResponse>("/v1/auth/phone/resend", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  startLogin: (provider: PortalAuthProvider, intent: PortalAuthIntent) => {
    window.location.assign(`/auth/oidc/${provider}/start?intent=${intent}`);
  },
  registerBusiness: (body: {
    legalName: string;
    tradingName?: string;
    country: string;
    businessType: string;
    industry?: string;
    registrationNumber?: string;
    taxIdentificationNumber?: string;
    registeredAddressLine1?: string;
    registeredAddressLine2?: string;
    registeredAddressCity?: string;
    registeredAddressState?: string;
    registeredAddressPostalCode?: string;
    registeredAddressCountry?: string;
    operatingAddressLine1?: string;
    operatingAddressLine2?: string;
    operatingAddressCity?: string;
    operatingAddressState?: string;
    operatingAddressPostalCode?: string;
    operatingAddressCountry?: string;
    website?: string;
    contactEmail?: string;
    contactPhone?: string;
    registrationDate?: string;
  }) =>
    request<{ business: BusinessProfile; message: string }>("/v1/businesses/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getBusinessProfile: () =>
    request<{ business: BusinessProfile }>("/v1/businesses/profile"),
  updateBusinessProfile: (body: Partial<{
    legalName: string;
    tradingName: string;
    country: string;
    businessType: string;
    industry: string;
    registrationNumber: string;
    taxIdentificationNumber: string;
    registeredAddressLine1: string;
    registeredAddressLine2: string;
    registeredAddressCity: string;
    registeredAddressState: string;
    registeredAddressPostalCode: string;
    registeredAddressCountry: string;
    operatingAddressLine1: string;
    operatingAddressLine2: string;
    operatingAddressCity: string;
    operatingAddressState: string;
    operatingAddressPostalCode: string;
    operatingAddressCountry: string;
    website: string;
    contactEmail: string;
    contactPhone: string;
    registrationDate: string;
  }>) =>
    request<{ business: BusinessProfile; message: string }>("/v1/businesses/profile", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  getKybApplication: () =>
    request<{ kybApplication: KybApplication | null }>("/v1/businesses/kyb"),
  startKyb: () =>
    request<{ kybApplication: KybApplication; message: string }>("/v1/businesses/kyb/start", {
      method: "POST",
    }),
  transitionKyb: (body: {
    status: string;
    rejectionReason?: string;
  }) =>
    request<{ kybApplication: KybApplication; message: string }>("/v1/businesses/kyb/transition", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  uploadKybDocument: (body: {
    documentType: string;
    documentName: string;
    storageKey: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    expiryDate?: string;
  }) =>
    request<{ document: KybDocument; message: string }>("/v1/businesses/kyb/documents", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listKybDocuments: () =>
    request<{ documents: KybDocument[] }>("/v1/businesses/kyb/documents"),
  createInvitation: (body: { invitedEmail: string; role: string }) =>
    request<{ invitation: Invitation; token: string; message: string }>("/v1/businesses/invitations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getInvitations: () =>
    request<{ invitations: Invitation[] }>("/v1/businesses/invitations"),
  revokeInvitation: (invitationId: string) =>
    request<void>(`/v1/businesses/invitations/${encodeURIComponent(invitationId)}`, {
      method: "DELETE",
    }),
  acceptInvitation: (token: string) =>
    request<{ merchantId: string; role: string; message: string }>("/v1/businesses/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  getOnboardingStatus: () =>
    request<{ onboarding: OnboardingStatus }>("/v1/auth/onboarding-status"),
  getLedger: () =>
    request<{ entries: LedgerEntryRecord[]; balances: MerchantBalanceRecord[] }>("/api/ledger"),
  getPaymentLinks: async () =>
    (await request<{ links: PaymentLinkRecord[] }>("/api/payment-links")).links,
  createPaymentLink: async (body: {
    title: string;
    description?: string;
    amountMinor: number | null;
    currency: SupportedCurrency;
    enabledMethods: SupportedPaymentMethod[];
    reusable: boolean;
    expiresInDays?: number | null;
  }) =>
    (await request<{ link: PaymentLinkRecord }>("/api/payment-links", {
      method: "POST",
      body: JSON.stringify(body),
    })).link,
  togglePaymentLink: (id: string, active: boolean) =>
    request<{ id: string; active: boolean }>(`/api/payment-links/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ active }),
    }),
  getCheckoutSessions: async () =>
    (await request<{ sessions: CheckoutSessionRecord[] }>("/api/checkout-sessions")).sessions,
  createCheckoutSession: async (body: {
    amountMinor: number;
    currency: SupportedCurrency;
    description: string;
    enabledMethods: SupportedPaymentMethod[];
    customerEmail?: string;
    expiresInMinutes: number;
  }) =>
    (await request<{ session: CheckoutSessionRecord }>("/api/checkout-sessions", {
      method: "POST",
      body: JSON.stringify(body),
    })).session,
  getPublicCheckout: async (sessionId: string) =>
    (await request<{ session: PublicCheckoutSession }>(`/api/public/checkout/${encodeURIComponent(sessionId)}`)).session,
  payPublicCheckout: (
    sessionId: string,
    body: {
      paymentMethod: SupportedPaymentMethod;
      customerEmail: string;
      customerCountry: string;
      idempotencyKey?: string;
    }
  ) =>
    request<{ result: PaymentInitiationResult & { fraudScore?: number; fraudDecision?: string }; fromCache: boolean }>(
      `/api/public/checkout/${encodeURIComponent(sessionId)}/pay`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  getPublicPaymentLink: async (slug: string) =>
    (await request<{ link: PublicPaymentLink }>(`/api/public/pay/${encodeURIComponent(slug)}`)).link,
  payPublicPaymentLink: (
    slug: string,
    body: {
      paymentMethod: SupportedPaymentMethod;
      customerEmail: string;
      customerCountry: string;
      amountMinor?: number;
      idempotencyKey?: string;
    }
  ) =>
    request<{ result: PaymentInitiationResult & { fraudScore?: number; fraudDecision?: string }; fromCache: boolean }>(
      `/api/public/pay/${encodeURIComponent(slug)}/pay`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  getCustomers: async () =>
    (await request<{ customers: CustomerRecord[] }>("/api/customers")).customers,
  createCustomer: async (body: {
    name: string;
    email: string;
    phone?: string;
    country: string;
  }) =>
    (await request<{ customer: CustomerRecord }>("/api/customers", {
      method: "POST",
      body: JSON.stringify(body),
    })).customer,
  getInvoices: async () =>
    (await request<{ invoices: InvoiceRecord[] }>("/api/invoices")).invoices,
  getInvoiceSummary: async () =>
    (await request<{ summary: InvoiceSummary }>("/api/invoices/summary")).summary,
  createInvoice: (body: {
    customerId: string;
    currency: SupportedCurrency;
    dueDate: string;
    taxRateBps: number;
    notes?: string;
    issueImmediately: boolean;
    enabledMethods: SupportedPaymentMethod[];
    items: Array<{ description: string; quantity: number; unitPriceMinor: number }>;
  }) =>
    request<{
      id: string;
      invoiceNumber: string;
      status: string;
      totalMinor: string;
      checkoutSessionId: string | null;
    }>("/api/invoices", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateInvoice: (
    id: string,
    body: {
      customerId?: string;
      currency?: SupportedCurrency;
      dueDate?: string;
      taxRateBps?: number;
      notes?: string | null;
      items?: Array<{ description: string; quantity: number; unitPriceMinor: number }>;
    }
  ) =>
    request<{ id: string; status: string; totalMinor: string }>(
      `/api/invoices/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      }
    ),
  issueInvoice: (id: string) =>
    request<{ id: string; status: string; checkoutSessionId: string }>(
      `/api/invoices/${encodeURIComponent(id)}/issue`,
      { method: "POST", body: "{}" }
    ),
  duplicateInvoice: (id: string) =>
    request<{ id: string; invoiceNumber: string; status: string }>(
      `/api/invoices/${encodeURIComponent(id)}/duplicate`,
      { method: "POST", body: "{}" }
    ),
  markInvoicePaid: (id: string, body: { reference?: string; note?: string }) =>
    request<{ id: string; status: string; paidAt: string }>(
      `/api/invoices/${encodeURIComponent(id)}/mark-paid`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  remindInvoice: (id: string) =>
    request<{
      id: string;
      invoiceNumber: string;
      recipientEmail: string;
      subject: string;
      body: string;
      checkoutUrl: string | null;
    }>(`/api/invoices/${encodeURIComponent(id)}/remind`, {
      method: "POST",
      body: "{}",
    }),
  voidInvoice: (id: string) =>
    request<{ id: string; status: string }>(
      `/api/invoices/${encodeURIComponent(id)}/void`,
      { method: "POST", body: "{}" }
    ),
  deleteInvoice: (id: string) =>
    request<void>(`/api/invoices/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  getRiskRules: async () =>
    (await request<{ rules: FraudRuleRecord[] }>("/api/risk/rules")).rules,
  createRiskRule: async (body: {
    name: string;
    description: string;
    ruleType: FraudRuleType;
    valueText: string;
    currency: SupportedCurrency | null;
    weight: number;
    actionOverride: "approve" | "review" | "decline" | null;
  }) =>
    (await request<{ rule: FraudRuleRecord }>("/api/risk/rules", {
      method: "POST",
      body: JSON.stringify(body),
    })).rule,
  updateRiskRule: async (
    id: string,
    body: Partial<{ active: boolean; weight: number; valueText: string }>
  ) =>
    (await request<{ rule: FraudRuleRecord }>(`/api/risk/rules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    })).rule,
  deleteRiskRule: (id: string) =>
    request<void>(`/api/risk/rules/${encodeURIComponent(id)}`, { method: "DELETE" }),
  simulateRisk: async (body: {
    amountMinor: number;
    currency: SupportedCurrency;
    paymentMethod: SupportedPaymentMethod;
    customerEmail?: string;
    customerCountry?: string;
  }) =>
    (await request<{ simulation: FraudSimulationResult }>("/api/risk/simulate", {
      method: "POST",
      body: JSON.stringify(body),
    })).simulation,
  getRiskEvaluations: async () =>
    (await request<{ evaluations: FraudEvaluationRecord[] }>("/api/risk/evaluations")).evaluations,
  resolveRiskEvaluation: (id: string, body: { decision: "approve" | "decline"; notes: string }) =>
    request<{ status: string; decision: string }>(
      `/api/risk/evaluations/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  getTeam: () =>
    request<{
      members: TeamMemberRecord[];
      invitations: TeamInvitationRecord[];
      policies: ApprovalPolicyRecord[];
      requests: ApprovalRequestRecord[];
    }>("/api/team"),
  createTeamInvitation: (body: { email: string; role: MerchantMembership["role"] }) =>
    request<{ invitation: TeamInvitationRecord }>("/api/team/invitations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  revokeTeamInvitation: (id: string) =>
    request<void>(`/api/team/invitations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  updateTeamMemberRole: (id: string, role: MerchantMembership["role"]) =>
    request<{ member: TeamMemberRecord }>(`/api/team/members/${encodeURIComponent(id)}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  upsertApprovalPolicy: (body: {
    actionType: "refund" | "transfer";
    currency: SupportedCurrency;
    thresholdMinor: number;
    requiredApprovers: number;
    active: boolean;
  }) =>
    request<{ policy: ApprovalPolicyRecord }>("/api/team/policies", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  resolveApproval: (id: string, body: { decision: "approve" | "reject"; comment: string }) =>
    request<{ status: string; executionResult?: unknown }>(
      `/api/approvals/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  /* Payment Rails & Multi-Currency Wallet System */
  getRails: async () =>
    (await request<{ rails: PaymentRailDefinition[] }>("/api/rails")).rails,
  getWallets: async () =>
    (await request<{ wallets: WalletRecord[] }>("/api/wallets")).wallets,
  createWallet: async (body: {
    ownerType: "merchant" | "customer";
    customerId?: string | null;
    currency: SupportedCurrency;
    label?: string;
  }) =>
    (await request<{ wallet: WalletRecord }>("/api/wallets", {
      method: "POST",
      body: JSON.stringify(body),
    })).wallet,
  updateWalletStatus: async (id: string, status: "active" | "frozen", stepUpToken?: string) =>
    (await request<{ wallet: WalletRecord }>(`/api/wallets/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
      body: JSON.stringify({ status }),
    })).wallet,
  getWalletLedger: async (walletId?: string) =>
    (await request<{ entries: WalletLedgerEntry[] }>(
      walletId
        ? `/api/wallets/ledger?walletId=${encodeURIComponent(walletId)}`
        : "/api/wallets/ledger"
    )).entries,
  getWalletHolds: async () =>
    (await request<{ holds: WalletHoldRecord[] }>("/api/wallets/holds")).holds,
  createWalletHold: (id: string, body: { amountMinor: number; reason: string }) =>
    request<{ hold: WalletHoldRecord; wallet: WalletRecord }>(
      `/api/wallets/${encodeURIComponent(id)}/holds`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  getWalletRecharges: async () =>
    (await request<{ recharges: WalletRechargeRecord[] }>("/api/wallets/recharges")).recharges,
  rechargeWallet: (
    id: string,
    body: {
      amountMinor: number;
      paymentMethod: SupportedPaymentMethod;
      subProvider: string;
      accountHint?: string;
    },
    idempotencyKey: string
  ) =>
    request<{ recharge: WalletRechargeRecord; wallet: WalletRecord }>(
      `/api/wallets/${encodeURIComponent(id)}/recharge`,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(body),
      }
    ),
  getWalletTransfers: async () =>
    (await request<{ transfers: WalletTransferRecord[] }>("/api/wallets/transfers")).transfers,
  transferWalletInternal: (
    body: {
      sourceWalletId: string;
      destinationWallet: string;
      amountMinor: number;
      memo?: string;
    },
    idempotencyKey: string,
    stepUpToken?: string
  ) =>
    request<{
      transfer: WalletTransferRecord;
      sourceWallet: WalletRecord;
      destinationWallet: WalletRecord;
    }>("/api/wallets/transfers/internal", {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
        ...(stepUpToken ? { "X-Step-Up-Token": stepUpToken } : {}),
      },
      body: JSON.stringify(body),
    }),
  payoutFromWallet: (
    body: {
      sourceWalletId: string;
      destinationRail: "bank_transfer" | "mobile_money";
      subProvider: string;
      destinationLabel: string;
      accountNumber: string;
      beneficiaryId?: string | null;
      amountMinor: number;
      scheduleKind: "instant" | "scheduled" | "recurring";
      scheduledFor?: string | null;
      recurrenceRule?: "daily" | "weekly" | "biweekly" | "monthly" | null;
      memo?: string;
    },
    idempotencyKey: string,
    stepUpToken?: string
  ) =>
    request<{
      transfer: WalletTransferRecord;
      wallet?: WalletRecord;
      approvalRequestId?: string;
    }>("/api/wallets/transfers/payout", {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
        ...(stepUpToken ? { "X-Step-Up-Token": stepUpToken } : {}),
      },
      body: JSON.stringify(body),
    }),
  bulkTransferFromWallet: (
    body: {
      sourceWalletId: string;
      items: Array<{
        recipient: string;
        accountNumber: string;
        destinationRail: "smartpay_wallet" | "bank_transfer" | "mobile_money";
        subProvider: string;
        amountMinor: number;
        memo?: string;
      }>;
    },
    stepUpToken?: string
  ) =>
    request<{
      bulkBatchId: string;
      results: Array<{ recipient: string; status: string; transferId?: string; error?: string }>;
    }>("/api/wallets/transfers/bulk", {
      method: "POST",
      headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
      body: JSON.stringify(body),
    }),
  getWalletFxRates: () => request<WalletFxRatesResponse>("/api/wallets/fx/rates"),
  quoteWalletFx: async (body: {
    sourceCurrency: SupportedCurrency;
    targetCurrency: SupportedCurrency;
    sourceAmountMinor: number;
  }) =>
    (await request<{ quote: WalletFxQuote }>("/api/wallets/fx/quote", {
      method: "POST",
      body: JSON.stringify(body),
    })).quote,
  convertWalletFx: (
    body: {
      sourceWalletId: string;
      targetWalletId: string;
      sourceAmountMinor: number;
    },
    idempotencyKey: string
  ) =>
    request<{
      conversion: WalletFxConversionRecord;
      sourceWallet: WalletRecord;
      targetWallet: WalletRecord;
    }>("/api/wallets/fx/convert", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(body),
    }),
  getWalletFxHistory: async () =>
    (await request<{ conversions: WalletFxConversionRecord[] }>("/api/wallets/fx/history")).conversions,
  getWalletBeneficiaries: async () =>
    (await request<{ beneficiaries: WalletBeneficiaryRecord[] }>("/api/wallets/beneficiaries")).beneficiaries,
  createWalletBeneficiary: async (body: {
    label: string;
    beneficiaryType: "smartpay_wallet" | "bank_account" | "mobile_money";
    currency: SupportedCurrency;
    provider: string;
    accountNumber: string;
    routingCode?: string;
    country: string;
  }) =>
    (await request<{ beneficiary: WalletBeneficiaryRecord }>("/api/wallets/beneficiaries", {
      method: "POST",
      body: JSON.stringify(body),
    })).beneficiary,
  updateWalletBeneficiaryTrust: async (
    id: string,
    trustStatus: "trusted" | "cooling_off" | "blocked",
    stepUpToken?: string
  ) =>
    (await request<{ beneficiary: WalletBeneficiaryRecord }>(
      `/api/wallets/beneficiaries/${encodeURIComponent(id)}/trust`,
      {
        method: "PATCH",
        headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
        body: JSON.stringify({ trustStatus }),
      }
    )).beneficiary,
  deleteWalletBeneficiary: (id: string) =>
    request<void>(`/api/wallets/beneficiaries/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getWalletRequests: async () =>
    (await request<{ requests: WalletPaymentRequestRecord[] }>("/api/wallets/requests")).requests,
  createWalletRequest: async (body: {
    recipientWalletId: string;
    title: string;
    description?: string;
    amountMinor: number;
  }) =>
    (await request<{ request: WalletPaymentRequestRecord }>("/api/wallets/requests", {
      method: "POST",
      body: JSON.stringify(body),
    })).request,
  payWalletRequest: (id: string, payerWalletId: string, stepUpToken?: string) =>
    request<{ transfer: WalletTransferRecord }>(`/api/wallets/requests/${encodeURIComponent(id)}/pay`, {
      method: "POST",
      headers: stepUpToken ? { "X-Step-Up-Token": stepUpToken } : undefined,
      body: JSON.stringify({ payerWalletId }),
    }),
};
