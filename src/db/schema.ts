import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const merchants = pgTable("merchants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  country: text("country").notNull().default("GH"),
  businessType: text("business_type").notNull().default("registered_company"),
  environment: text("environment").notNull().default("sandbox"),
  kycTier: text("kyc_tier").notNull().default("unverified"), // unverified | basic | verified_id | full_business
  requireIndependentApproval: boolean("require_independent_approval").notNull().default(true),
  beneficiaryCoolingOffHours: integer("beneficiary_cooling_off_hours").notNull().default(24),
  apiKeyMaxAgeDays: integer("api_key_max_age_days").notNull().default(90),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const merchantMemberships = pgTable(
  "merchant_memberships",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("owner"),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("merchant_memberships_merchant_user_idx").on(
      table.merchantId,
      table.userId
    ),
  ]
);

export const teamInvitations = pgTable(
  "team_invitations",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedByUid: text("invited_by_uid").notNull(),
    invitedByEmail: text("invited_by_email").notNull(),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("team_invitations_merchant_idx").on(table.merchantId)]
);

export const approvalPolicies = pgTable(
  "approval_policies",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    actionType: text("action_type").notNull(),
    currency: text("currency").notNull(),
    thresholdMinor: bigint("threshold_minor", { mode: "number" }).notNull(),
    requiredApprovers: integer("required_approvers").notNull().default(1),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("approval_policies_unique_idx").on(
      table.merchantId,
      table.actionType,
      table.currency
    ),
  ]
);

export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    policyId: text("policy_id").references(() => approvalPolicies.id, {
      onDelete: "set null",
    }),
    actionType: text("action_type").notNull(),
    currency: text("currency").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    payloadJson: text("payload_json").notNull(),
    requestedByUid: text("requested_by_uid").notNull(),
    requestedByEmail: text("requested_by_email").notNull(),
    requiredApprovers: integer("required_approvers").notNull().default(1),
    reason: text("reason").notNull().default(""),
    status: text("status").notNull().default("pending"),
    approvalsJson: text("approvals_json").notNull().default("[]"),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("approval_requests_merchant_status_idx").on(
      table.merchantId,
      table.status
    ),
  ]
);

export const customers = pgTable(
  "customers",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    country: text("country").notNull().default("GH"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("customers_merchant_idx").on(table.merchantId)]
);

export const paymentLinks = pgTable(
  "payment_links",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    amountMinor: bigint("amount_minor", { mode: "number" }),
    currency: text("currency").notNull(),
    enabledMethodsJson: text("enabled_methods_json").notNull(),
    reusable: boolean("reusable").notNull().default(true),
    active: boolean("active").notNull().default(true),
    expiresAt: timestamp("expires_at"),
    paymentCount: integer("payment_count").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("payment_links_merchant_idx").on(table.merchantId)]
);

export const checkoutSessions = pgTable(
  "checkout_sessions",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    paymentLinkId: text("payment_link_id").references(() => paymentLinks.id, {
      onDelete: "set null",
    }),
    invoiceId: text("invoice_id"),
    customerId: text("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    description: text("description").notNull(),
    enabledMethodsJson: text("enabled_methods_json").notNull(),
    status: text("status").notNull().default("open"),
    transactionId: text("transaction_id"),
    customerEmail: text("customer_email"),
    expiresAt: timestamp("expires_at").notNull(),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("checkout_sessions_merchant_idx").on(table.merchantId)]
);

export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    invoiceNumber: text("invoice_number").notNull(),
    currency: text("currency").notNull(),
    dueDate: text("due_date").notNull(),
    subtotalMinor: bigint("subtotal_minor", { mode: "number" }).notNull(),
    taxRateBps: integer("tax_rate_bps").notNull().default(0),
    taxMinor: bigint("tax_minor", { mode: "number" }).notNull().default(0),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    status: text("status").notNull().default("draft"),
    paymentLinkId: text("payment_link_id").references(() => paymentLinks.id, {
      onDelete: "set null",
    }),
    checkoutSessionId: text("checkout_session_id"),
    notes: text("notes"),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("invoices_merchant_number_idx").on(
      table.merchantId,
      table.invoiceNumber
    ),
    index("invoices_merchant_idx").on(table.merchantId),
  ]
);

export const invoiceItems = pgTable(
  "invoice_items",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "number" }).notNull(),
    lineTotalMinor: bigint("line_total_minor", { mode: "number" }).notNull(),
  },
  (table) => [index("invoice_items_invoice_idx").on(table.invoiceId)]
);

export const transactions = pgTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerId: text("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    checkoutSessionId: text("checkout_session_id"),
    paymentLinkId: text("payment_link_id"),
    invoiceId: text("invoice_id"),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    refundedAmountMinor: bigint("refunded_amount_minor", { mode: "number" })
      .notNull()
      .default(0),
    currency: text("currency").notNull(),
    paymentMethod: text("payment_method").notNull(),
    provider: text("provider").notNull(),
    providerReference: text("provider_reference"),
    status: text("status").notNull(),
    fraudScore: integer("fraud_score").notNull().default(0),
    fraudDecision: text("fraud_decision").notNull().default("approve"),
    description: text("description"),
    customerEmail: text("customer_email"),
    customerCountry: text("customer_country"),
    failureReason: text("failure_reason"),
    idempotencyKey: text("idempotency_key"),
    authorizedAt: timestamp("authorized_at"),
    capturedAt: timestamp("captured_at"),
    settledAt: timestamp("settled_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("transactions_merchant_created_idx").on(
      table.merchantId,
      table.createdAt
    ),
    index("transactions_merchant_status_idx").on(table.merchantId, table.status),
  ]
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id"),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    account: text("account").notNull(),
    creditMinor: bigint("credit_minor", { mode: "number" }).notNull().default(0),
    debitMinor: bigint("debit_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull(),
    reference: text("reference").notNull(),
    postingReference: text("posting_reference").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("ledger_entries_merchant_idx").on(table.merchantId)]
);

export const merchantBalances = pgTable(
  "merchant_balances",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    currency: text("currency").notNull(),
    availableMinor: bigint("available_minor", { mode: "number" })
      .notNull()
      .default(0),
    pendingMinor: bigint("pending_minor", { mode: "number" })
      .notNull()
      .default(0),
    reservedMinor: bigint("reserved_minor", { mode: "number" })
      .notNull()
      .default(0),
    settledMinor: bigint("settled_minor", { mode: "number" })
      .notNull()
      .default(0),
    refundedMinor: bigint("refunded_minor", { mode: "number" })
      .notNull()
      .default(0),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("merchant_balances_merchant_currency_idx").on(
      table.merchantId,
      table.currency
    ),
  ]
);

export const settlementBatches = pgTable(
  "settlement_batches",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    currency: text("currency").notNull(),
    totalAmountMinor: bigint("total_amount_minor", { mode: "number" }).notNull(),
    transactionCount: integer("transaction_count").notNull().default(1),
    status: text("status").notNull().default("open"),
    settlementType: text("settlement_type").notNull().default("t1"),
    scheduleAt: timestamp("schedule_at").notNull(),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("settlement_batches_merchant_idx").on(table.merchantId)]
);

export const settlementBatchItems = pgTable(
  "settlement_batch_items",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id")
      .notNull()
      .references(() => settlementBatches.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id")
      .notNull()
      .unique()
      .references(() => transactions.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  }
);

export const refunds = pgTable(
  "refunds",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("completed"),
    providerReference: text("provider_reference"),
    reason: text("reason"),
    idempotencyKey: text("idempotency_key"),
    approvalRequestId: text("approval_request_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("refunds_merchant_idx").on(table.merchantId)]
);

export const transfers = pgTable(
  "transfers",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    sourceAccount: text("source_account").notNull(),
    destinationAccount: text("destination_account").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("completed"),
    provider: text("provider").notNull().default("era_ledger"),
    providerReference: text("provider_reference"),
    description: text("description"),
    idempotencyKey: text("idempotency_key").notNull(),
    approvalRequestId: text("approval_request_id"),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("transfers_merchant_idx").on(table.merchantId)]
);

export const chargebacks = pgTable(
  "chargebacks",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending"),
    evidence: text("evidence"),
    providerReference: text("provider_reference"),
    evidenceSubmittedAt: timestamp("evidence_submitted_at"),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("chargebacks_merchant_idx").on(table.merchantId)]
);

export const fraudRules = pgTable(
  "fraud_rules",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    ruleType: text("rule_type").notNull(),
    operator: text("operator").notNull(),
    valueText: text("value_text").notNull(),
    currency: text("currency"),
    weight: integer("weight").notNull().default(25),
    actionOverride: text("action_override"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("fraud_rules_merchant_idx").on(table.merchantId)]
);

export const fraudEvaluations = pgTable(
  "fraud_evaluations",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id").references(() => transactions.id, {
      onDelete: "cascade",
    }),
    score: integer("score").notNull(),
    decision: text("decision").notNull(),
    triggeredRulesJson: text("triggered_rules_json").notNull().default("[]"),
    inputSnapshotJson: text("input_snapshot_json").notNull().default("{}"),
    reviewerUid: text("reviewer_uid"),
    reviewerEmail: text("reviewer_email"),
    reviewerNotes: text("reviewer_notes"),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("fraud_evaluations_merchant_decision_idx").on(
      table.merchantId,
      table.decision
    ),
  ]
);

export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id").notNull(),
    key: text("key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    payloadHash: text("payload_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    responseJson: text("response_json").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("idempotency_records_merchant_key_idx").on(
      table.merchantId,
      table.key
    ),
  ]
);

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id").notNull(),
    topic: text("topic").notNull(),
    payloadJson: text("payload_json").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("outbox_events_merchant_idx").on(table.merchantId)]
);

export const apiAuditEvents = pgTable(
  "api_audit_events",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id").notNull(),
    seq: integer("seq"),
    correlationId: text("correlation_id"),
    actorUid: text("actor_uid"),
    actorEmail: text("actor_email"),
    actorRole: text("actor_role"),
    actorIp: text("actor_ip"),
    userAgent: text("user_agent"),
    sessionId: text("session_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    summary: text("summary").notNull(),
    beforeStateJson: text("before_state_json"),
    afterStateJson: text("after_state_json"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    prevHash: text("prev_hash"),
    eventHash: text("event_hash"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("api_audit_events_merchant_idx").on(table.merchantId),
    index("api_audit_events_merchant_seq_idx").on(table.merchantId, table.seq),
    index("api_audit_events_correlation_idx").on(table.correlationId),
  ]
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    scopesJson: text("scopes_json").notNull(),
    status: text("status").notNull().default("active"),
    expiresAt: timestamp("expires_at"),
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("api_keys_merchant_idx").on(table.merchantId)]
);

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secretHash: text("secret_hash").notNull(),
    eventsJson: text("events_json").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("webhook_endpoints_merchant_idx").on(table.merchantId)]
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    status: text("status").notNull().default("delivered"),
    attempts: integer("attempts").notNull().default(1),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("webhook_deliveries_endpoint_idx").on(table.endpointId)]
);

export const refundPolicies = pgTable("refund_policies", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .unique()
    .references(() => merchants.id, { onDelete: "cascade" }),
  maxRefundPercentage: integer("max_refund_percentage").notNull(),
  maxRefundAmountMinor: bigint("max_refund_amount_minor", { mode: "number" }),
  allowPartialRefunds: boolean("allow_partial_refunds").notNull().default(true),
  refundWindowDays: integer("refund_window_days").notNull().default(30),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const reconciliationRecords = pgTable(
  "reconciliation_records",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    expectedStatus: text("expected_status").notNull(),
    actualStatus: text("actual_status").notNull(),
    expectedAmountMinor: bigint("expected_amount_minor", {
      mode: "number",
    }).notNull(),
    actualAmountMinor: bigint("actual_amount_minor", {
      mode: "number",
    }).notNull(),
    expectedProviderRef: text("expected_provider_ref"),
    actualProviderRef: text("actual_provider_ref"),
    status: text("status").notNull(),
    evidenceSource: text("evidence_source").notNull(),
    evidenceReference: text("evidence_reference"),
    currency: text("currency").notNull(),
    actualCurrency: text("actual_currency").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("reconciliation_records_merchant_idx").on(table.merchantId)]
);

/* ------------------------------------------------------------------ */
/* SmartPay Multi-Currency Wallet System (Real-Money SQL Ledger)      */
/* ------------------------------------------------------------------ */

export const wallets = pgTable(
  "wallets",
  {
    id: text("id").primaryKey(),
    walletNumber: text("wallet_number").notNull().unique(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    ownerType: text("owner_type").notNull(), // "merchant" | "customer"
    ownerKey: text("owner_key").notNull(), // "merchant" or customerId (non-null for reliable uniqueness)
    customerId: text("customer_id").references(() => customers.id, {
      onDelete: "cascade",
    }),
    currency: text("currency").notNull(),
    label: text("label").notNull(),
    availableMinor: bigint("available_minor", { mode: "number" }).notNull().default(0),
    pendingMinor: bigint("pending_minor", { mode: "number" }).notNull().default(0),
    reservedMinor: bigint("reserved_minor", { mode: "number" }).notNull().default(0),
    status: text("status").notNull().default("active"), // "active" | "frozen" | "closed"
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("wallets_owner_currency_idx").on(
      table.merchantId,
      table.ownerType,
      table.ownerKey,
      table.currency
    ),
    index("wallets_merchant_idx").on(table.merchantId),
  ]
);

export const walletLedgerEntries = pgTable(
  "wallet_ledger_entries",
  {
    id: text("id").primaryKey(),
    walletId: text("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    journalId: text("journal_id").notNull(),
    entryType: text("entry_type").notNull(), // recharge | transfer_in | transfer_out | fx_out | fx_in | hold | release | checkout_payment | adjustment | fee
    direction: text("direction").notNull(), // "debit" | "credit"
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    balanceAfterMinor: bigint("balance_after_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    counterparty: text("counterparty").notNull(),
    rail: text("rail"),
    subProvider: text("sub_provider"),
    description: text("description").notNull(),
    reference: text("reference").notNull().unique(),
    actorUid: text("actor_uid"),
    actorEmail: text("actor_email"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("wallet_ledger_wallet_idx").on(table.walletId),
    index("wallet_ledger_merchant_idx").on(table.merchantId),
    index("wallet_ledger_journal_idx").on(table.journalId),
  ]
);

export const walletHolds = pgTable(
  "wallet_holds",
  {
    id: text("id").primaryKey(),
    walletId: text("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("active"), // "active" | "released" | "captured"
    referenceId: text("reference_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    releasedAt: timestamp("released_at"),
  },
  (table) => [index("wallet_holds_wallet_idx").on(table.walletId)]
);

export const walletRecharges = pgTable(
  "wallet_recharges",
  {
    id: text("id").primaryKey(),
    walletId: text("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    netCreditedMinor: bigint("net_credited_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    paymentMethod: text("payment_method").notNull(),
    subProvider: text("sub_provider").notNull(),
    provider: text("provider").notNull(),
    mode: text("mode").notNull().default("sandbox"),
    status: text("status").notNull().default("completed"),
    accountHint: text("account_hint"),
    externalReference: text("external_reference"),
    idempotencyKey: text("idempotency_key"),
    journalId: text("journal_id").notNull(),
    fraudScore: integer("fraud_score").notNull().default(0),
    fraudDecision: text("fraud_decision").notNull().default("approve"),
    createdByEmail: text("created_by_email"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("wallet_recharges_merchant_idx").on(table.merchantId),
    index("wallet_recharges_wallet_idx").on(table.walletId),
  ]
);

export const walletBeneficiaries = pgTable(
  "wallet_beneficiaries",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    beneficiaryType: text("beneficiary_type").notNull(), // "smartpay_wallet" | "bank_account" | "mobile_money"
    currency: text("currency").notNull(),
    provider: text("provider").notNull(),
    accountNumber: text("account_number").notNull(),
    routingCode: text("routing_code"),
    country: text("country").notNull().default("GH"),
    verified: boolean("verified").notNull().default(false),
    trustStatus: text("trust_status").notNull().default("cooling_off"), // "cooling_off" | "trusted" | "blocked"
    trustedAt: timestamp("trusted_at"),
    addedByUid: text("added_by_uid"),
    addedByEmail: text("added_by_email"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("wallet_beneficiaries_merchant_idx").on(table.merchantId)]
);

export const walletTransfers = pgTable(
  "wallet_transfers",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    sourceWalletId: text("source_wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "restrict" }),
    destinationWalletId: text("destination_wallet_id").references(() => wallets.id, {
      onDelete: "restrict",
    }),
    beneficiaryId: text("beneficiary_id").references(() => walletBeneficiaries.id, {
      onDelete: "set null",
    }),
    transferType: text("transfer_type").notNull(), // "internal" | "bank_payout" | "mobile_money_payout" | "fx_conversion" | "bulk_item" | "request_payment"
    bulkBatchId: text("bulk_batch_id"),
    destinationLabel: text("destination_label").notNull(),
    destinationRail: text("destination_rail").notNull(),
    destinationSubProvider: text("destination_sub_provider"),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull(),
    targetCurrency: text("target_currency"),
    convertedAmountMinor: bigint("converted_amount_minor", { mode: "number" }),
    fxRateText: text("fx_rate_text"),
    scheduleKind: text("schedule_kind").notNull().default("instant"), // "instant" | "scheduled" | "recurring"
    scheduledFor: timestamp("scheduled_for"),
    recurrenceRule: text("recurrence_rule"),
    memo: text("memo").notNull().default(""),
    status: text("status").notNull().default("completed"), // "completed" | "scheduled" | "pending_approval" | "processing" | "failed" | "cancelled"
    idempotencyKey: text("idempotency_key"),
    journalId: text("journal_id"),
    approvalRequestId: text("approval_request_id"),
    createdByEmail: text("created_by_email"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    executedAt: timestamp("executed_at"),
  },
  (table) => [
    index("wallet_transfers_merchant_idx").on(table.merchantId),
    index("wallet_transfers_source_idx").on(table.sourceWalletId),
  ]
);

export const walletFxConversions = pgTable(
  "wallet_fx_conversions",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    sourceWalletId: text("source_wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "restrict" }),
    targetWalletId: text("target_wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "restrict" }),
    sourceCurrency: text("source_currency").notNull(),
    targetCurrency: text("target_currency").notNull(),
    sourceAmountMinor: bigint("source_amount_minor", { mode: "number" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    rateText: text("rate_text").notNull(),
    targetAmountMinor: bigint("target_amount_minor", { mode: "number" }).notNull(),
    journalId: text("journal_id").notNull(),
    actorEmail: text("actor_email"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("wallet_fx_merchant_idx").on(table.merchantId)]
);

export const walletPaymentRequests = pgTable(
  "wallet_payment_requests",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    recipientWalletId: text("recipient_wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("pending"), // "pending" | "paid" | "cancelled"
    paidByWalletId: text("paid_by_wallet_id").references(() => wallets.id, {
      onDelete: "set null",
    }),
    paidTransferId: text("paid_transfer_id").references(() => walletTransfers.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    paidAt: timestamp("paid_at"),
  },
  (table) => [index("wallet_payment_requests_merchant_idx").on(table.merchantId)]
);

/* ------------------------------------------------------------------ */
/* SmartPay Security, Identity Verification (KYC/KYB) & Traceability  */
/* ------------------------------------------------------------------ */

export const identityVerifications = pgTable("identity_verifications", {
  id: text("id").primaryKey(),
  merchantId: text("merchant_id")
    .notNull()
    .unique()
    .references(() => merchants.id, { onDelete: "cascade" }),
  tier: text("tier").notNull().default("unverified"), // unverified | basic | verified_id | full_business
  status: text("status").notNull().default("not_started"), // not_started | submitted | under_review | approved | additional_info_required | rejected | expired
  providerMode: text("provider_mode").notNull().default("manual_review"),
  legalEntityName: text("legal_entity_name"),
  reviewerUid: text("reviewer_uid"),
  reviewerEmail: text("reviewer_email"),
  decisionNotes: text("decision_notes"),
  submittedAt: timestamp("submitted_at"),
  reviewedAt: timestamp("reviewed_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const identityDocuments = pgTable(
  "identity_documents",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    verificationId: text("verification_id")
      .notNull()
      .references(() => identityVerifications.id, { onDelete: "cascade" }),
    submittedByUid: text("submitted_by_uid").notNull(),
    submittedByEmail: text("submitted_by_email").notNull(),
    documentType: text("document_type").notNull(), // national_id | passport | drivers_license | business_registration | tax_id
    issuingCountry: text("issuing_country").notNull(),
    legalName: text("legal_name").notNull(),
    numberCiphertext: text("number_ciphertext").notNull(),
    numberIv: text("number_iv").notNull(),
    numberAuthTag: text("number_auth_tag").notNull(),
    keyVersion: text("key_version").notNull().default("v1"),
    maskedNumber: text("masked_number").notNull(),
    blindHash: text("blind_hash").notNull(),
    expiryDate: text("expiry_date"),
    fileName: text("file_name"),
    fileMimeType: text("file_mime_type"),
    fileSizeBytes: integer("file_size_bytes"),
    fileSha256: text("file_sha256"),
    status: text("status").notNull().default("submitted"), // submitted | under_review | approved | additional_info_required | rejected | expired
    duplicateFlag: boolean("duplicate_flag").notNull().default(false),
    watchlistFlag: boolean("watchlist_flag").notNull().default(false),
    reviewReason: text("review_reason"),
    reviewedByEmail: text("reviewed_by_email"),
    reviewedAt: timestamp("reviewed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("identity_docs_merchant_idx").on(table.merchantId),
    index("identity_docs_blind_hash_idx").on(table.blindHash),
    index("identity_docs_status_idx").on(table.status),
  ]
);

export const watchlistHashes = pgTable(
  "watchlist_hashes",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    blindHash: text("blind_hash").notNull(),
    label: text("label").notNull(),
    reason: text("reason").notNull(),
    addedByEmail: text("added_by_email").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("watchlist_hashes_merchant_hash_idx").on(table.merchantId, table.blindHash),
  ]
);

export const userMfaFactors = pgTable(
  "user_mfa_factors",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    methodType: text("method_type").notNull(), // totp | webauthn
    name: text("name").notNull(),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    keyVersion: text("key_version").notNull().default("v1"),
    isVerified: boolean("is_verified").notNull().default(false),
    isPrimary: boolean("is_primary").notNull().default(false),
    lastCounterStep: integer("last_counter_step"),
    lastUsedAt: timestamp("last_used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("user_mfa_factors_user_idx").on(table.userId)]
);

export const userRecoveryCodes = pgTable(
  "user_recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("user_recovery_codes_user_idx").on(table.userId)]
);

export const userDeviceSessions = pgTable(
  "user_device_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    deviceFingerprint: text("device_fingerprint").notNull(),
    deviceLabel: text("device_label").notNull(),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
    authProvider: text("auth_provider").notNull().default("firebase"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    revokeReason: text("revoke_reason"),
  },
  (table) => [
    index("user_device_sessions_user_idx").on(table.userId),
    index("user_device_sessions_merchant_idx").on(table.merchantId),
  ]
);

export const loginSecurityEvents = pgTable(
  "login_security_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    merchantId: text("merchant_id").notNull(),
    email: text("email").notNull(),
    event: text("event").notNull(),
    outcome: text("outcome").notNull(), // success | denied | pending
    reasonCode: text("reason_code"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    sessionId: text("session_id"),
    correlationId: text("correlation_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("login_security_events_merchant_idx").on(table.merchantId),
    index("login_security_events_user_idx").on(table.userId),
  ]
);

export const stepUpProofs = pgTable(
  "step_up_proofs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id").notNull(),
    sessionId: text("session_id"),
    actionType: text("action_type").notNull(),
    targetId: text("target_id"),
    tokenHash: text("token_hash").notNull().unique(),
    ipAddress: text("ip_address"),
    expiresAt: timestamp("expires_at").notNull(),
    consumedAt: timestamp("consumed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("step_up_proofs_user_idx").on(table.userId)]
);

export const merchantIpAllowlist = pgTable(
  "merchant_ip_allowlist",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    cidrOrIp: text("cidr_or_ip").notNull(),
    label: text("label").notNull(),
    active: boolean("active").notNull().default(true),
    createdByEmail: text("created_by_email").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("merchant_ip_allowlist_merchant_idx").on(table.merchantId)]
);
