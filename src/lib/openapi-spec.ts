import { getRailCatalogWithStatus, SUPPORTED_CURRENCIES } from "./roles.ts";

export interface ApiEndpointDoc {
  id: string;
  group: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  summary: string;
  description: string;
  auth: "public" | "required";
  scopes: string[];
  supportsIdempotency?: boolean;
  sampleBody?: Record<string, unknown>;
  queryParams?: Array<{ name: string; example: string; description: string }>;
}

export const DEVELOPER_API_ENDPOINTS: ApiEndpointDoc[] = [
  // Discovery
  {
    id: "meta",
    group: "Discovery",
    method: "GET",
    path: "/v1",
    summary: "API discovery root",
    description: "Returns API version, authentication modes, and resource directory links.",
    auth: "public",
    scopes: [],
  },
  {
    id: "openapi",
    group: "Discovery",
    method: "GET",
    path: "/v1/openapi.json",
    summary: "OpenAPI 3.0.3 schema",
    description: "Download the live machine-readable OpenAPI specification for codegen and testing.",
    auth: "public",
    scopes: [],
  },
  {
    id: "payment-methods",
    group: "Discovery",
    method: "GET",
    path: "/v1/payment-methods",
    summary: "List payment rails & currencies",
    description: "Returns active payment rails (Cards, Mobile Money, Bank, USSD, QR, Tap, Wallet), supported currencies, and live/sandbox mode.",
    auth: "public",
    scopes: [],
  },

  // Account & Balances
  {
    id: "account",
    group: "Account & Balances",
    method: "GET",
    path: "/v1/account",
    summary: "Get workspace account",
    description: "Returns the authenticated merchant workspace, environment, active scopes, and credential metadata.",
    auth: "required",
    scopes: ["payments:read", "identity:read", "api_keys:read"],
  },
  {
    id: "balances",
    group: "Account & Balances",
    method: "GET",
    path: "/v1/balances",
    summary: "Get ledger balances",
    description: "Authoritative available, pending, reserved, settled, and refunded balances per currency.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "fx-quote",
    group: "Account & Balances",
    method: "GET",
    path: "/v1/fx/quote",
    summary: "Get indicative FX quote",
    description: "Computes indicative cross-currency rate, transparent 0.50% spread, and net target minor units.",
    auth: "required",
    scopes: ["payments:read"],
    queryParams: [
      { name: "from", example: "USD", description: "Source ISO currency code" },
      { name: "to", example: "GHS", description: "Target ISO currency code" },
      { name: "amountMinor", example: "10000", description: "Amount in source minor units" },
    ],
  },

  // Payments
  {
    id: "payments-create",
    group: "Payments",
    method: "POST",
    path: "/v1/payments",
    summary: "Create payment",
    description: "Evaluates fraud rules, records atomic double-entry ledger entries, and returns the resulting payment object.",
    auth: "required",
    scopes: ["payments:write"],
    supportsIdempotency: true,
    sampleBody: {
      amountMinor: 25000,
      currency: "USD",
      paymentMethod: "card",
      description: "Order #1042",
      customerEmail: "buyer@example.com",
      customerCountry: "GH",
    },
  },
  {
    id: "payments-list",
    group: "Payments",
    method: "GET",
    path: "/v1/payments",
    summary: "List payments",
    description: "Paginated transaction listing filtered by status, currency, paymentMethod, or customerEmail.",
    auth: "required",
    scopes: ["payments:read"],
    queryParams: [
      { name: "limit", example: "20", description: "Max records (1–100)" },
      { name: "offset", example: "0", description: "Pagination offset" },
      { name: "status", example: "captured", description: "Optional status filter" },
      { name: "currency", example: "USD", description: "Optional currency code" },
    ],
  },
  {
    id: "payments-get",
    group: "Payments",
    method: "GET",
    path: "/v1/payments/{id}",
    summary: "Retrieve payment",
    description: "Returns a single payment with linked ledger entries and fraud evaluation.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "payments-cancel",
    group: "Payments",
    method: "POST",
    path: "/v1/payments/{id}/cancel",
    summary: "Cancel pending payment",
    description: "Cancels a pending or authorized payment that has not been captured yet.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: { reason: "Customer cancelled order" },
  },

  // Refunds
  {
    id: "refunds-create",
    group: "Refunds",
    method: "POST",
    path: "/v1/refunds",
    summary: "Create refund",
    description: "Issues a full or partial refund atomically, honoring refund policies and dual-control approval thresholds.",
    auth: "required",
    scopes: ["refunds:write"],
    supportsIdempotency: true,
    sampleBody: {
      transactionId: "txn_replace_with_real_id",
      amountMinor: 5000,
      reason: "Partial order adjustment",
    },
  },
  {
    id: "refunds-list",
    group: "Refunds",
    method: "GET",
    path: "/v1/refunds",
    summary: "List refunds",
    description: "Returns paginated refunds for the authenticated merchant workspace.",
    auth: "required",
    scopes: ["refunds:read"],
  },
  {
    id: "refunds-get",
    group: "Refunds",
    method: "GET",
    path: "/v1/refunds/{id}",
    summary: "Retrieve refund",
    description: "Returns details for a single refund record.",
    auth: "required",
    scopes: ["refunds:read"],
  },

  // Transfers
  {
    id: "transfers-create",
    group: "Transfers & Payouts",
    method: "POST",
    path: "/v1/transfers",
    summary: "Create transfer / payout",
    description: "Debits an internal account and posts a transfer or payout atomically with approval policy checks.",
    auth: "required",
    scopes: ["transfers:write"],
    supportsIdempotency: true,
    sampleBody: {
      sourceAccount: "merchant_available",
      destinationAccount: "beneficiary_01",
      amountMinor: 10000,
      currency: "USD",
      description: "Vendor settlement",
    },
  },
  {
    id: "transfers-list",
    group: "Transfers & Payouts",
    method: "GET",
    path: "/v1/transfers",
    summary: "List transfers",
    description: "Returns paginated transfers and payouts for the workspace.",
    auth: "required",
    scopes: ["transfers:read"],
  },
  {
    id: "transfers-get",
    group: "Transfers & Payouts",
    method: "GET",
    path: "/v1/transfers/{id}",
    summary: "Retrieve transfer",
    description: "Returns details for a single transfer.",
    auth: "required",
    scopes: ["transfers:read"],
  },

  // Customers
  {
    id: "customers-list",
    group: "Customers",
    method: "GET",
    path: "/v1/customers",
    summary: "List customers",
    description: "Search and list merchant customers by name or email.",
    auth: "required",
    scopes: ["payments:read"],
    queryParams: [
      { name: "q", example: "", description: "Optional search term" },
      { name: "limit", example: "25", description: "Max records (1–100)" },
    ],
  },
  {
    id: "customers-create",
    group: "Customers",
    method: "POST",
    path: "/v1/customers",
    summary: "Create customer",
    description: "Creates a new customer record scoped to the authenticated merchant.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      name: "Ama Mensah",
      email: "ama@example.com",
      phone: "+233200000000",
      country: "GH",
    },
  },
  {
    id: "customers-get",
    group: "Customers",
    method: "GET",
    path: "/v1/customers/{id}",
    summary: "Retrieve customer",
    description: "Returns a customer profile along with payment count and recent transactions.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "customers-update",
    group: "Customers",
    method: "PATCH",
    path: "/v1/customers/{id}",
    summary: "Update customer",
    description: "Updates customer contact details.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: { name: "Ama K. Mensah", phone: "+233200000001" },
  },
  {
    id: "customers-delete",
    group: "Customers",
    method: "DELETE",
    path: "/v1/customers/{id}",
    summary: "Delete customer",
    description: "Deletes a customer record if no restricted invoices reference it.",
    auth: "required",
    scopes: ["payments:write"],
  },

  // Payment Links & Checkout
  {
    id: "payment-links-list",
    group: "Checkout & Links",
    method: "GET",
    path: "/v1/payment-links",
    summary: "List payment links",
    description: "Lists all hosted payment links and their payment counters.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "payment-links-create",
    group: "Checkout & Links",
    method: "POST",
    path: "/v1/payment-links",
    summary: "Create payment link",
    description: "Creates a shareable hosted payment URL (/pay/:slug) with configurable payment rails.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      title: "Pro Plan Subscription",
      description: "Monthly merchant billing",
      amountMinor: 4900,
      currency: "USD",
      enabledMethods: ["card", "mobile_money", "bank_transfer"],
      reusable: true,
    },
  },
  {
    id: "payment-links-get",
    group: "Checkout & Links",
    method: "GET",
    path: "/v1/payment-links/{id}",
    summary: "Retrieve payment link",
    description: "Returns a payment link by ID or slug.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "payment-links-update",
    group: "Checkout & Links",
    method: "PATCH",
    path: "/v1/payment-links/{id}",
    summary: "Update payment link",
    description: "Updates title, description, or active toggle.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: { active: true, title: "Updated Plan Link" },
  },
  {
    id: "checkout-create",
    group: "Checkout & Links",
    method: "POST",
    path: "/v1/checkout/sessions",
    summary: "Create checkout session",
    description: "Creates a short-lived hosted checkout session returning a ready /checkout/:id URL.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      amountMinor: 15000,
      currency: "USD",
      description: "Checkout Order #2091",
      customerEmail: "shopper@example.com",
      enabledMethods: ["card", "mobile_money", "qr"],
      expiresInMinutes: 30,
    },
  },
  {
    id: "checkout-get",
    group: "Checkout & Links",
    method: "GET",
    path: "/v1/checkout/sessions/{id}",
    summary: "Retrieve checkout session",
    description: "Checks status and linked transaction ID for a checkout session.",
    auth: "required",
    scopes: ["payments:read"],
  },

  // Invoices
  {
    id: "invoices-summary",
    group: "Invoices",
    method: "GET",
    path: "/v1/invoices/summary",
    summary: "Invoice aging & revenue summary",
    description: "Returns counts for draft, open, overdue, paid, and void invoices plus currency totals and collection rate.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "invoices-list",
    group: "Invoices",
    method: "GET",
    path: "/v1/invoices",
    summary: "List invoices",
    description: "Returns invoices ordered by newest first with derived overdue flags and checkout URLs.",
    auth: "required",
    scopes: ["payments:read"],
    queryParams: [
      { name: "status", example: "open", description: "Optional status filter (draft, open, overdue, paid, void)" },
      { name: "limit", example: "50", description: "Max records (1–100)" },
    ],
  },
  {
    id: "invoices-create",
    group: "Invoices",
    method: "POST",
    path: "/v1/invoices",
    summary: "Create invoice",
    description: "Creates an itemized invoice with server-computed subtotal, tax, and total minor units. Set issueImmediately=true to also generate a hosted checkout URL.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      customerId: "cus_replace_with_real_id",
      currency: "USD",
      dueDate: "2027-01-31",
      taxRateBps: 500,
      issueImmediately: true,
      enabledMethods: ["card", "mobile_money", "bank_transfer"],
      notes: "Net 30 — thank you for your business.",
      items: [{ description: "Platform integration fee", quantity: 1, unitPriceMinor: 50000 }],
    },
  },
  {
    id: "invoices-get",
    group: "Invoices",
    method: "GET",
    path: "/v1/invoices/{id}",
    summary: "Retrieve invoice",
    description: "Returns invoice details, customer info, checkout link, and all line items.",
    auth: "required",
    scopes: ["payments:read"],
  },
  {
    id: "invoices-update",
    group: "Invoices",
    method: "PATCH",
    path: "/v1/invoices/{id}",
    summary: "Update draft invoice",
    description: "Updates notes, due date, tax rate, currency, or line items on a draft invoice.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      dueDate: "2027-02-15",
      taxRateBps: 750,
      notes: "Updated payment terms.",
    },
  },
  {
    id: "invoices-finalize",
    group: "Invoices",
    method: "POST",
    path: "/v1/invoices/{id}/finalize",
    summary: "Issue draft invoice & create checkout link",
    description: "Transitions a draft invoice to open status and attaches a hosted /checkout/:id payment URL.",
    auth: "required",
    scopes: ["payments:write"],
  },
  {
    id: "invoices-duplicate",
    group: "Invoices",
    method: "POST",
    path: "/v1/invoices/{id}/duplicate",
    summary: "Duplicate invoice",
    description: "Clones an existing invoice and its line items into a new draft invoice.",
    auth: "required",
    scopes: ["payments:write"],
  },
  {
    id: "invoices-mark-paid",
    group: "Invoices",
    method: "POST",
    path: "/v1/invoices/{id}/mark-paid",
    summary: "Mark invoice paid (off-platform)",
    description: "Records an external settlement (bank wire, cash, check) and closes any open checkout session.",
    auth: "required",
    scopes: ["payments:write"],
    sampleBody: {
      reference: "WIRE-2027-001",
      note: "Confirmed in corporate bank account.",
    },
  },
  {
    id: "invoices-void",
    group: "Invoices",
    method: "POST",
    path: "/v1/invoices/{id}/void",
    summary: "Void unpaid invoice",
    description: "Cancels a draft or open invoice and expires its checkout session.",
    auth: "required",
    scopes: ["payments:write"],
  },
  {
    id: "invoices-delete",
    group: "Invoices",
    method: "DELETE",
    path: "/v1/invoices/{id}",
    summary: "Delete draft invoice",
    description: "Deletes a draft invoice permanently (open/paid invoices must be voided or refunded).",
    auth: "required",
    scopes: ["payments:write"],
  },

  // Webhooks
  {
    id: "webhooks-list",
    group: "Webhooks",
    method: "GET",
    path: "/v1/webhooks",
    summary: "List webhook endpoints",
    description: "Lists registered HTTPS webhook destinations (secret hashes are never exposed).",
    auth: "required",
    scopes: ["webhooks:read"],
  },
  {
    id: "webhooks-create",
    group: "Webhooks",
    method: "POST",
    path: "/v1/webhooks",
    summary: "Register webhook endpoint",
    description: "Registers a public HTTPS endpoint for signed SmartPay event deliveries.",
    auth: "required",
    scopes: ["webhooks:write"],
    sampleBody: {
      url: "https://example.com/webhooks/smartpay",
      secret: "whsec_replace_with_strong_secret",
      events: ["payment.captured", "payment.failed", "refund.completed"],
    },
  },
  {
    id: "webhooks-get",
    group: "Webhooks",
    method: "GET",
    path: "/v1/webhooks/{id}",
    summary: "Retrieve webhook endpoint",
    description: "Returns endpoint configuration and recent delivery counts.",
    auth: "required",
    scopes: ["webhooks:read"],
  },
  {
    id: "webhooks-update",
    group: "Webhooks",
    method: "PATCH",
    path: "/v1/webhooks/{id}",
    summary: "Update webhook endpoint",
    description: "Updates URL, subscribed event types, or active state.",
    auth: "required",
    scopes: ["webhooks:write"],
    sampleBody: { active: true, events: ["payment.captured", "refund.completed"] },
  },
  {
    id: "webhooks-delete",
    group: "Webhooks",
    method: "DELETE",
    path: "/v1/webhooks/{id}",
    summary: "Delete webhook endpoint",
    description: "Removes a webhook endpoint permanently.",
    auth: "required",
    scopes: ["webhooks:write"],
  },
  {
    id: "webhooks-deliveries",
    group: "Webhooks",
    method: "GET",
    path: "/v1/webhooks/{id}/deliveries",
    summary: "List webhook deliveries",
    description: "Inspect recent event payloads, HTTP codes, and retry attempts.",
    auth: "required",
    scopes: ["webhooks:read"],
  },
  {
    id: "webhooks-test",
    group: "Webhooks",
    method: "POST",
    path: "/v1/webhooks/{id}/test",
    summary: "Enqueue signed test webhook",
    description: "Records a synthetic ping.test delivery payload and previews the HMAC-SHA256 signing format.",
    auth: "required",
    scopes: ["webhooks:write"],
    sampleBody: { eventType: "ping.test" },
  },
  {
    id: "webhooks-verify",
    group: "Webhooks",
    method: "POST",
    path: "/v1/webhooks/verify-signature",
    summary: "Verify webhook signature",
    description: "Cryptographically verifies an X-SmartPay-Signature header (t=...,v1=...) against a raw payload and secret using constant-time HMAC-SHA256.",
    auth: "public",
    scopes: [],
    sampleBody: {
      payload: "{\"id\":\"evt_123\",\"type\":\"payment.captured\"}",
      signatureHeader: "t=1735400000,v1=replace_with_hmac",
      secret: "whsec_your_signing_secret",
      toleranceSeconds: 300,
    },
  },

  // Observability
  {
    id: "ledger-entries",
    group: "Observability",
    method: "GET",
    path: "/v1/ledger/entries",
    summary: "List ledger entries",
    description: "Read-only double-entry journal postings with posting references.",
    auth: "required",
    scopes: ["payments:read"],
    queryParams: [
      { name: "limit", example: "50", description: "Max entries (1–200)" },
      { name: "currency", example: "USD", description: "Optional currency code" },
    ],
  },
  {
    id: "settlements-list",
    group: "Observability",
    method: "GET",
    path: "/v1/settlements",
    summary: "List settlement batches",
    description: "Returns settlement batch totals, schedules, and statuses.",
    auth: "required",
    scopes: ["settlements:read"],
  },
  {
    id: "disputes-list",
    group: "Observability",
    method: "GET",
    path: "/v1/disputes",
    summary: "List disputes / chargebacks",
    description: "Returns open and resolved chargeback records.",
    auth: "required",
    scopes: ["payments:read", "chargebacks:write"],
  },
  {
    id: "risk-evaluations",
    group: "Observability",
    method: "GET",
    path: "/v1/risk/evaluations",
    summary: "List risk evaluations",
    description: "Recent fraud scoring decisions and triggered rule weights.",
    auth: "required",
    scopes: ["risk:read"],
  },
  {
    id: "events-list",
    group: "Observability",
    method: "GET",
    path: "/v1/events",
    summary: "List audit & API events",
    description: "Tamper-evident merchant audit stream with secrets automatically redacted.",
    auth: "required",
    scopes: ["trace:read", "api_keys:read"],
  },
];

export function buildOpenApiSpec(baseUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const ep of DEVELOPER_API_ENDPOINTS) {
    const openApiPath = ep.path;
    if (!paths[openApiPath]) paths[openApiPath] = {};

    const parameters: Array<Record<string, unknown>> = [];
    const pathMatches = openApiPath.matchAll(/\{([^}]+)\}/g);
    for (const m of pathMatches) {
      parameters.push({
        name: m[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      });
    }
    if (ep.queryParams) {
      for (const qp of ep.queryParams) {
        parameters.push({
          name: qp.name,
          in: "query",
          required: false,
          description: qp.description,
          schema: { type: "string", example: qp.example },
        });
      }
    }
    if (ep.supportsIdempotency) {
      parameters.push({
        name: "Idempotency-Key",
        in: "header",
        required: false,
        description: "Unique key ensuring safe retries for mutating requests.",
        schema: { type: "string", maxLength: 128 },
      });
    }

    const operation: Record<string, unknown> = {
      operationId: ep.id,
      tags: [ep.group],
      summary: ep.summary,
      description: ep.description,
      security:
        ep.auth === "public"
          ? []
          : [{ apiKeyBearer: [] }, { apiKeyHeader: [] }],
      parameters,
      responses: {
        "200": { description: "Successful response" },
        ...(ep.method === "POST" ? { "201": { description: "Resource created" } } : {}),
        ...(ep.method === "DELETE" ? { "204": { description: "Resource deleted" } } : {}),
        "400": { description: "Validation error" },
        "401": { description: "Authentication failed or missing credential" },
        "403": { description: "Insufficient scope or IP blocked" },
        "404": { description: "Resource not found" },
        "429": { description: "Rate limit exceeded" },
      },
    };

    if (ep.sampleBody) {
      operation.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: { type: "object" },
            example: ep.sampleBody,
          },
        },
      };
    }

    paths[openApiPath][ep.method.toLowerCase()] = operation;
  }

  return {
    openapi: "3.0.3",
    info: {
      title: "SmartPay Developer API",
      version: "1.0.0",
      description:
        "Complete REST API for payments, refunds, transfers, customers, payment links, hosted checkout, invoices, signed webhooks, double-entry ledger inspection, and risk evaluations.",
    },
    servers: [{ url: baseUrl || "/", description: "Current SmartPay server" }],
    components: {
      securitySchemes: {
        apiKeyBearer: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "era_test_...",
          description: "Pass your SmartPay API key as Authorization: Bearer <api_key>.",
        },
        apiKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "X-API-Key",
          description: "Pass your SmartPay API key in the X-API-Key header.",
        },
      },
    },
    "x-supported-currencies": SUPPORTED_CURRENCIES,
    "x-payment-rails": getRailCatalogWithStatus().map((r) => ({
      id: r.id,
      label: r.label,
      mode: r.mode,
    })),
    paths,
  };
}
