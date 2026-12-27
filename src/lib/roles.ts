export type EraRole =
  | "owner"
  | "admin"
  | "finance"
  | "operator"
  | "developer"
  | "auditor"
  | "viewer";

export type EraScope =
  | "payments:read"
  | "payments:write"
  | "refunds:read"
  | "refunds:write"
  | "transfers:read"
  | "transfers:write"
  | "settlements:read"
  | "reconciliation:read"
  | "reconciliation:write"
  | "chargebacks:write"
  | "webhooks:read"
  | "webhooks:write"
  | "api_keys:read"
  | "api_keys:write"
  | "policies:read"
  | "policies:write"
  | "operations:read"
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

const ALL_SCOPES: EraScope[] = [
  "payments:read",
  "payments:write",
  "refunds:read",
  "refunds:write",
  "transfers:read",
  "transfers:write",
  "settlements:read",
  "reconciliation:read",
  "reconciliation:write",
  "chargebacks:write",
  "webhooks:read",
  "webhooks:write",
  "api_keys:read",
  "api_keys:write",
  "policies:read",
  "policies:write",
  "operations:read",
  "risk:read",
  "risk:write",
  "team:read",
  "team:write",
  "approvals:read",
  "approvals:write",
  "identity:read",
  "identity:write",
  "identity:review",
  "trace:read",
  "security:write",
];

export const ROLE_SCOPES: Record<EraRole, EraScope[]> = {
  owner: ALL_SCOPES,
  admin: ALL_SCOPES,
  finance: [
    "payments:read",
    "payments:write",
    "refunds:read",
    "refunds:write",
    "transfers:read",
    "transfers:write",
    "settlements:read",
    "reconciliation:read",
    "reconciliation:write",
    "chargebacks:write",
    "policies:read",
    "policies:write",
    "risk:read",
    "approvals:read",
    "approvals:write",
    "team:read",
    "identity:read",
    "identity:write",
    "trace:read",
  ],
  operator: [
    "payments:read",
    "payments:write",
    "refunds:read",
    "refunds:write",
    "transfers:read",
    "transfers:write",
    "chargebacks:write",
    "risk:read",
    "risk:write",
    "approvals:read",
    "identity:read",
  ],
  developer: [
    "payments:read",
    "webhooks:read",
    "webhooks:write",
    "api_keys:read",
    "api_keys:write",
    "operations:read",
    "identity:read",
    "trace:read",
  ],
  auditor: [
    "payments:read",
    "refunds:read",
    "transfers:read",
    "settlements:read",
    "reconciliation:read",
    "policies:read",
    "risk:read",
    "team:read",
    "approvals:read",
    "operations:read",
    "identity:read",
    "trace:read",
  ],
  viewer: [
    "payments:read",
    "refunds:read",
    "transfers:read",
    "settlements:read",
    "reconciliation:read",
    "identity:read",
  ],
};

export function getScopesForRole(role: string): EraScope[] {
  return ROLE_SCOPES[role as EraRole] ?? ROLE_SCOPES.viewer;
}

export const SUPPORTED_CURRENCIES = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const SUPPORTED_METHODS = [
  "card",
  "mobile_money",
  "bank_transfer",
  "digital_wallet",
  "ussd",
  "qr",
  "tap",
  "smartpay_wallet",
] as const;
export type SupportedPaymentMethod = (typeof SUPPORTED_METHODS)[number];

export interface RailSubProvider {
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
  subProviders: RailSubProvider[];
  supportsRecharge: boolean;
  supportsPayout: boolean;
  supportsCheckout: boolean;
}

export const PAYMENT_RAIL_CATALOG: PaymentRailDefinition[] = [
  {
    id: "card",
    label: "Cards (Debit / Credit)",
    shortLabel: "Cards",
    description: "Visa, Mastercard, American Express, and Verve cards with 3DS2 verification.",
    supportsRecharge: true,
    supportsPayout: false,
    supportsCheckout: true,
    subProviders: [
      { id: "visa", label: "Visa", region: "Global", feeBps: 240, settlementHint: "Instant wallet credit" },
      { id: "mastercard", label: "Mastercard", region: "Global", feeBps: 240, settlementHint: "Instant wallet credit" },
      { id: "amex", label: "American Express", region: "Global", feeBps: 290, settlementHint: "Instant wallet credit" },
      { id: "verve", label: "Verve", region: "NG / West Africa", feeBps: 180, settlementHint: "Instant wallet credit" },
    ],
  },
  {
    id: "mobile_money",
    label: "Mobile Money",
    shortLabel: "Mobile Money",
    description: "Direct push prompts across major regional mobile money networks.",
    supportsRecharge: true,
    supportsPayout: true,
    supportsCheckout: true,
    subProviders: [
      { id: "mtn_momo", label: "MTN MoMo", region: "GH / UG / NG / ZA", feeBps: 120, settlementHint: "Under 1 minute" },
      { id: "telecel_cash", label: "Telecel Cash", region: "GH", feeBps: 120, settlementHint: "Under 1 minute" },
      { id: "airteltigo_money", label: "AirtelTigo Money", region: "GH / UG / KE", feeBps: 120, settlementHint: "Under 1 minute" },
      { id: "mpesa", label: "M-Pesa", region: "KE / TZ / ZA", feeBps: 130, settlementHint: "Under 1 minute" },
      { id: "orange_money", label: "Orange Money", region: "West / Central Africa", feeBps: 135, settlementHint: "1–2 minutes" },
    ],
  },
  {
    id: "bank_transfer",
    label: "Bank Rails (ACH / SEPA / Wire)",
    shortLabel: "Bank Transfer",
    description: "Local instant bank transfers, ACH debit, SEPA Credit, and SWIFT wires.",
    supportsRecharge: true,
    supportsPayout: true,
    supportsCheckout: true,
    subProviders: [
      { id: "instant_bank", label: "Instant Local Bank Transfer", region: "Global", feeBps: 60, settlementHint: "Minutes" },
      { id: "ach", label: "ACH (US)", region: "United States", feeBps: 50, settlementHint: "1–2 business days" },
      { id: "sepa", label: "SEPA Credit / Instant", region: "Europe", feeBps: 45, settlementHint: "Seconds to T+1" },
      { id: "swift_wire", label: "SWIFT / International Wire", region: "Global", feeBps: 150, settlementHint: "1–3 business days" },
      { id: "direct_debit", label: "Direct Debit", region: "UK / EU / US", feeBps: 70, settlementHint: "T+2" },
    ],
  },
  {
    id: "digital_wallet",
    label: "Digital Wallets",
    shortLabel: "Digital Wallets",
    description: "One-tap tokenized checkout via Apple Pay, Google Pay, and PayPal.",
    supportsRecharge: true,
    supportsPayout: false,
    supportsCheckout: true,
    subProviders: [
      { id: "apple_pay", label: "Apple Pay", region: "Global", feeBps: 230, settlementHint: "Instant" },
      { id: "google_pay", label: "Google Pay", region: "Global", feeBps: 230, settlementHint: "Instant" },
      { id: "paypal", label: "PayPal", region: "Global", feeBps: 290, settlementHint: "Instant" },
    ],
  },
  {
    id: "ussd",
    label: "USSD Dial Code",
    shortLabel: "USSD",
    description: "Offline-friendly bank and telco dial codes for feature phones.",
    supportsRecharge: true,
    supportsPayout: false,
    supportsCheckout: true,
    subProviders: [
      { id: "bank_ussd", label: "Instant Bank USSD", region: "GH / NG / KE", feeBps: 100, settlementHint: "Instant" },
      { id: "telco_ussd", label: "Carrier USSD Prompt", region: "Sub-Saharan Africa", feeBps: 110, settlementHint: "Instant" },
    ],
  },
  {
    id: "qr",
    label: "QR Code Pay",
    shortLabel: "QR Code",
    description: "Dynamic EMVCo and SmartPay interoperable QR codes.",
    supportsRecharge: true,
    supportsPayout: false,
    supportsCheckout: true,
    subProviders: [
      { id: "smartpay_qr", label: "SmartPay Dynamic QR", region: "Global", feeBps: 50, settlementHint: "Instant" },
      { id: "emvco_qr", label: "EMVCo Interoperable QR", region: "Global", feeBps: 90, settlementHint: "Instant" },
    ],
  },
  {
    id: "tap",
    label: "Tap to Pay / NFC",
    shortLabel: "Tap / NFC",
    description: "Contactless NFC card and mobile device tap acceptance.",
    supportsRecharge: true,
    supportsPayout: false,
    supportsCheckout: true,
    subProviders: [
      { id: "nfc_contactless", label: "NFC Contactless", region: "Global", feeBps: 195, settlementHint: "Instant" },
    ],
  },
  {
    id: "smartpay_wallet",
    label: "SmartPay Wallet",
    shortLabel: "SmartPay Wallet",
    description: "Zero-redirect instant settlement directly from a SmartPay wallet balance.",
    supportsRecharge: false,
    supportsPayout: true,
    supportsCheckout: true,
    subProviders: [
      { id: "internal_ledger", label: "SmartPay Instant Balance", region: "Internal Ledger", feeBps: 0, settlementHint: "Real-time atomic" },
    ],
  },
];

export function selectProviderForRail(
  method: SupportedPaymentMethod,
  currency: SupportedCurrency
): { provider: string; mode: "live" | "sandbox" } {
  const hasStripe = Boolean(process.env["STRIPE_API_KEY"]);
  const hasMomo = Boolean(
    process.env["MTN_MOMO_COLLECTION_USER_ID"] &&
      process.env["MTN_MOMO_COLLECTION_API_KEY"] &&
      process.env["MTN_MOMO_SUBSCRIPTION_KEY"]
  );

  if (method === "smartpay_wallet") {
    return { provider: "smartpay_ledger", mode: "live" };
  }
  if (method === "card") {
    return hasStripe
      ? { provider: "stripe", mode: "live" }
      : { provider: "smartpay_sandbox_card", mode: "sandbox" };
  }
  if (method === "mobile_money") {
    const momoCurrencies = new Set(["GHS", "NGN", "KES", "UGX", "ZAR"]);
    if (hasMomo && momoCurrencies.has(currency)) {
      return { provider: "mtn_momo", mode: "live" };
    }
    return { provider: "smartpay_sandbox_momo", mode: "sandbox" };
  }
  return { provider: `smartpay_sandbox_${method}`, mode: "sandbox" };
}

export function getRailCatalogWithStatus() {
  const hasStripe = Boolean(process.env["STRIPE_API_KEY"]);
  const hasMomo = Boolean(
    process.env["MTN_MOMO_COLLECTION_USER_ID"] &&
      process.env["MTN_MOMO_COLLECTION_API_KEY"] &&
      process.env["MTN_MOMO_SUBSCRIPTION_KEY"]
  );
  return PAYMENT_RAIL_CATALOG.map((rail) => {
    const mode: "live" | "sandbox" =
      rail.id === "smartpay_wallet"
        ? "live"
        : rail.id === "card" && hasStripe
          ? "live"
          : rail.id === "mobile_money" && hasMomo
            ? "live"
            : "sandbox";
    return { ...rail, mode };
  });
}

// Indicative FX reference rates relative to USD for conversion previews & ledger swaps
export const FX_RATES_PER_USD: Record<SupportedCurrency, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  GHS: 15.2,
  NGN: 1580,
  KES: 129.5,
  UGX: 3720,
  ZAR: 18.4,
};

export function quoteFxConversion(
  fromCurrency: SupportedCurrency,
  toCurrency: SupportedCurrency,
  sourceAmountMinor: number
): {
  rate: number;
  feeMinor: number;
  targetAmountMinor: number;
} {
  if (fromCurrency === toCurrency) {
    return { rate: 1, feeMinor: 0, targetAmountMinor: sourceAmountMinor };
  }
  const fromRate = FX_RATES_PER_USD[fromCurrency];
  const toRate = FX_RATES_PER_USD[toCurrency];
  const rate = toRate / fromRate;
  const feeMinor = Math.max(0, Math.round(sourceAmountMinor * 0.005)); // 0.50% transparent FX spread
  const netSource = Math.max(0, sourceAmountMinor - feeMinor);
  const targetAmountMinor = Math.max(0, Math.round(netSource * rate));
  return { rate, feeMinor, targetAmountMinor };
}
