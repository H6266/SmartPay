import { FX_RATES_PER_USD, type SupportedCurrency } from "./roles.ts";

export type KycTier = "unverified" | "basic" | "verified_id" | "full_business";

export type KycDocumentType =
  | "national_id"
  | "passport"
  | "drivers_license"
  | "business_registration"
  | "tax_id";

export interface KycTierDefinition {
  id: KycTier;
  label: string;
  description: string;
  perTransactionUsdMinor: number;
  dailyOutboundUsdMinor: number;
  stepUpThresholdUsdMinor: number;
  requiresOfficialId: boolean;
  requiresBusinessDocs: boolean;
}

export const KYC_TIER_DEFINITIONS: Record<KycTier, KycTierDefinition> = {
  unverified: {
    id: "unverified",
    label: "Unverified",
    description: "Sandbox and starter limits until an official ID is verified.",
    perTransactionUsdMinor: 100_00, // $100
    dailyOutboundUsdMinor: 250_00, // $250
    stepUpThresholdUsdMinor: 50_00, // $50
    requiresOfficialId: false,
    requiresBusinessDocs: false,
  },
  basic: {
    id: "basic",
    label: "Basic Verification",
    description: "Email confirmed with verification submission in progress.",
    perTransactionUsdMinor: 500_00, // $500
    dailyOutboundUsdMinor: 1_500_00, // $1,500
    stepUpThresholdUsdMinor: 200_00, // $200
    requiresOfficialId: false,
    requiresBusinessDocs: false,
  },
  verified_id: {
    id: "verified_id",
    label: "Verified ID",
    description: "Approved National ID, Passport, or Driver's License on file.",
    perTransactionUsdMinor: 10_000_00, // $10,000
    dailyOutboundUsdMinor: 25_000_00, // $25,000
    stepUpThresholdUsdMinor: 1_000_00, // $1,000
    requiresOfficialId: true,
    requiresBusinessDocs: false,
  },
  full_business: {
    id: "full_business",
    label: "Full Business KYB",
    description: "Approved official ID plus Business Registration / Tax ID.",
    perTransactionUsdMinor: 100_000_00, // $100,000
    dailyOutboundUsdMinor: 250_000_00, // $250,000
    stepUpThresholdUsdMinor: 5_000_00, // $5,000
    requiresOfficialId: true,
    requiresBusinessDocs: true,
  },
};

export const KYC_DOCUMENT_LABELS: Record<KycDocumentType, string> = {
  national_id: "National ID / Ghana Card",
  passport: "Passport",
  drivers_license: "Driver's License",
  business_registration: "Business Registration",
  tax_id: "Tax Identification (TIN)",
};

export const ALLOWED_KYC_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export const MAX_KYC_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export function convertUsdMinorToCurrencyMinor(
  usdMinor: number,
  currency: string
): number {
  const code = currency.toUpperCase() as SupportedCurrency;
  const rate = FX_RATES_PER_USD[code] ?? 1;
  return Math.round(usdMinor * rate);
}

export function convertCurrencyMinorToUsdMinor(
  amountMinor: number,
  currency: string
): number {
  const code = currency.toUpperCase() as SupportedCurrency;
  const rate = FX_RATES_PER_USD[code] ?? 1;
  if (rate <= 0) return amountMinor;
  return Math.round(amountMinor / rate);
}

export function getLimitsForTier(tierRaw: string, currency = "USD") {
  const tier = (tierRaw in KYC_TIER_DEFINITIONS ? tierRaw : "unverified") as KycTier;
  const def = KYC_TIER_DEFINITIONS[tier];
  return {
    tier: def.id,
    label: def.label,
    description: def.description,
    currency: currency.toUpperCase(),
    perTransactionMinor: convertUsdMinorToCurrencyMinor(def.perTransactionUsdMinor, currency),
    dailyOutboundMinor: convertUsdMinorToCurrencyMinor(def.dailyOutboundUsdMinor, currency),
    stepUpThresholdMinor: convertUsdMinorToCurrencyMinor(def.stepUpThresholdUsdMinor, currency),
    perTransactionUsdMinor: def.perTransactionUsdMinor,
    dailyOutboundUsdMinor: def.dailyOutboundUsdMinor,
    stepUpThresholdUsdMinor: def.stepUpThresholdUsdMinor,
  };
}

export interface KycProviderAdapterStatus {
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

export function getKycProviderStatus(): KycProviderAdapterStatus {
  const adapters = [
    {
      id: "smile_id",
      name: "Smile ID",
      configured: Boolean(process.env["SMILE_ID_PARTNER_ID"] && process.env["SMILE_ID_API_KEY"]),
      regions: "GH, NG, KE, ZA, UG",
      requiredEnvVars: ["SMILE_ID_PARTNER_ID", "SMILE_ID_API_KEY"],
    },
    {
      id: "dojah",
      name: "Dojah",
      configured: Boolean(process.env["DOJAH_APP_ID"] && process.env["DOJAH_SECRET_KEY"]),
      regions: "GH, NG, KE",
      requiredEnvVars: ["DOJAH_APP_ID", "DOJAH_SECRET_KEY"],
    },
    {
      id: "persona",
      name: "Persona",
      configured: Boolean(process.env["PERSONA_API_KEY"]),
      regions: "Global",
      requiredEnvVars: ["PERSONA_API_KEY"],
    },
    {
      id: "onfido",
      name: "Onfido",
      configured: Boolean(process.env["ONFIDO_API_TOKEN"]),
      regions: "Global",
      requiredEnvVars: ["ONFIDO_API_TOKEN"],
    },
  ];

  const active = adapters.find((a) => a.configured) ?? null;
  return {
    activeMode: active ? "external_provider" : "manual_review",
    configuredProvider: active?.name ?? null,
    liveGovernmentDbLookup: Boolean(active),
    adapters,
  };
}
