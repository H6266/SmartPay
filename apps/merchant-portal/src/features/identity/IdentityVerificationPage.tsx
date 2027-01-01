import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  IdCard,
  Lock,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { StepUpModal } from "../../components/security/StepUpModal";
import {
  LiveCameraCapture,
  revokeEvidenceUrl,
  type CapturedEvidence,
} from "../../components/kyc/LiveCameraCapture";
import { SUPPORTED_COUNTRIES } from "../auth/SignupPage";
import { formatMinorUnits } from "../../format";
import {
  securityPortalApi,
  type KycDocumentRecord,
  type KycDocumentType,
} from "../../security-api";

type WizardStep = 1 | 2 | 3 | 4;

const WIZARD_STEPS: Array<{ id: WizardStep; title: string; subtitle: string }> = [
  { id: 1, title: "Country & ID", subtitle: "Document details" },
  { id: 2, title: "Document scan", subtitle: "Camera or upload" },
  { id: 3, title: "Live selfie", subtitle: "Lighting & frame check" },
  { id: 4, title: "Review & submit", subtitle: "Encrypted vault" },
];

const DOC_TYPE_OPTIONS: Array<{
  value: KycDocumentType;
  label: string;
  hint: string;
  businessDoc?: boolean;
}> = [
  { value: "national_id", label: "National ID / Ghana Card", hint: "Front of government ID card" },
  { value: "passport", label: "Passport", hint: "Photo & MRZ information page" },
  { value: "drivers_license", label: "Driver's License", hint: "Valid photo license" },
  {
    value: "business_registration",
    label: "Business Registration",
    hint: "Certificate of incorporation",
    businessDoc: true,
  },
  {
    value: "tax_id",
    label: "Tax Identification (TIN)",
    hint: "Official tax certificate",
    businessDoc: true,
  },
];

const STATUS_STYLES: Record<string, string> = {
  approved: "text-emerald-700 dark:text-emerald-400",
  submitted: "text-sky-700 dark:text-sky-400",
  under_review: "text-amber-700 dark:text-amber-400",
  additional_info_required: "text-amber-700 dark:text-amber-400",
  rejected: "text-rose-700 dark:text-rose-400",
  expired: "text-rose-700 dark:text-rose-400",
  not_started: "text-slate-600 dark:text-slate-400",
};

function maskPreviewNumber(value: string): string {
  const cleaned = value.trim();
  if (!cleaned) return "—";
  if (cleaned.length <= 4) return "••••";
  return `${"•".repeat(Math.min(cleaned.length - 4, 10))}${cleaned.slice(-4)}`;
}

function getInitialCountry(): string {
  try {
    const saved = sessionStorage.getItem("smartpay_signup_country")?.toUpperCase();
    if (saved && /^[A-Z]{2}$/.test(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return "GH";
}

function renderDocIcon(type: KycDocumentType) {
  if (type === "passport") return <FileText className="h-4 w-4" />;
  if (type === "drivers_license") return <CreditCard className="h-4 w-4" />;
  if (type === "business_registration" || type === "tax_id") return <Building2 className="h-4 w-4" />;
  return <IdCard className="h-4 w-4" />;
}

export default function IdentityVerificationPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"submit" | "queue">("submit");
  const [limitCurrency, setLimitCurrency] = useState<"USD" | "GHS" | "EUR" | "GBP">("USD");

  // 4-step Grey-style live verification wizard state
  const [step, setStep] = useState<WizardStep>(1);
  const [stepError, setStepError] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState<KycDocumentType>("national_id");
  const [issuingCountry, setIssuingCountry] = useState<string>(getInitialCountry);
  const [useCustomCountry, setUseCustomCountry] = useState<boolean>(
    () => !SUPPORTED_COUNTRIES.some((c) => c.code === getInitialCountry())
  );
  const [legalName, setLegalName] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [docEvidence, setDocEvidence] = useState<CapturedEvidence | null>(null);
  const [selfieEvidence, setSelfieEvidence] = useState<CapturedEvidence | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Refs to clean up object URLs on unmount
  const docEvidenceRef = useRef<CapturedEvidence | null>(null);
  const selfieEvidenceRef = useRef<CapturedEvidence | null>(null);
  docEvidenceRef.current = docEvidence;
  selfieEvidenceRef.current = selfieEvidence;

  useEffect(() => {
    return () => {
      revokeEvidenceUrl(docEvidenceRef.current);
      revokeEvidenceUrl(selfieEvidenceRef.current);
    };
  }, []);

  // Review queue state
  const [queueFilter, setQueueFilter] = useState("all");
  const [selectedDoc, setSelectedDoc] = useState<KycDocumentRecord | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [reviewTier, setReviewTier] = useState<"basic" | "verified_id" | "full_business">("verified_id");
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});
  const [revealReason, setRevealReason] = useState("");
  const [stepUpDocId, setStepUpDocId] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);

  // Watchlist form
  const [wlCountry, setWlCountry] = useState("GH");
  const [wlNumber, setWlNumber] = useState("");
  const [wlLabel, setWlLabel] = useState("");
  const [wlReason, setWlReason] = useState("");

  const statusQuery = useQuery({
    queryKey: ["identity-status"],
    queryFn: securityPortalApi.getIdentityStatus,
    retry: false,
  });

  const secOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });

  const queueQuery = useQuery({
    queryKey: ["identity-review-queue", queueFilter],
    queryFn: () => securityPortalApi.getReviewQueue(queueFilter),
    enabled: Boolean(statusQuery.data?.canReview && tab === "queue"),
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: securityPortalApi.submitIdentityDocument,
    onSuccess: (res) => {
      setSubmitError(null);
      setStepError(null);
      setSubmitNotice(
        `Submitted ${res.document.documentLabel} (${res.document.maskedNumber}) to the encrypted vault for review.`
      );
      setDocumentNumber("");
      setExpiryDate("");
      revokeEvidenceUrl(docEvidenceRef.current);
      revokeEvidenceUrl(selfieEvidenceRef.current);
      setDocEvidence(null);
      setSelfieEvidence(null);
      setStep(1);
      void queryClient.invalidateQueries({ queryKey: ["identity-status"] });
      void queryClient.invalidateQueries({ queryKey: ["identity-review-queue"] });
    },
    onError: (err) => {
      setSubmitNotice(null);
      setSubmitError(err instanceof Error ? err.message : "Could not submit document.");
    },
  });

  const reviewMutation = useMutation({
    mutationFn: ({
      docId,
      decision,
    }: {
      docId: string;
      decision: "approved" | "additional_info_required" | "rejected";
    }) =>
      securityPortalApi.reviewIdentityDocument(docId, {
        decision,
        targetTier: decision === "approved" ? reviewTier : undefined,
        reason: reviewReason.trim() || `Compliance decision: ${decision}`,
      }),
    onSuccess: (res) => {
      setQueueError(null);
      setQueueNotice(
        `Updated document ${res.document.maskedNumber} to ${res.document.status.replaceAll("_", " ")}${res.appliedTier ? ` (tier: ${res.appliedTier})` : ""}.`
      );
      setReviewReason("");
      setSelectedDoc(null);
      void queryClient.invalidateQueries({ queryKey: ["identity-status"] });
      void queryClient.invalidateQueries({ queryKey: ["identity-review-queue"] });
    },
    onError: (err) => {
      setQueueNotice(null);
      setQueueError(err instanceof Error ? err.message : "Review update failed.");
    },
  });

  const watchlistMutation = useMutation({
    mutationFn: securityPortalApi.addWatchlistEntry,
    onSuccess: () => {
      setWlNumber("");
      setWlLabel("");
      setWlReason("");
      setQueueNotice("Added blind-hashed document identifier to watchlist.");
    },
    onError: (err) =>
      setQueueError(err instanceof Error ? err.message : "Failed to add watchlist entry."),
  });

  const selectedDocOption =
    DOC_TYPE_OPTIONS.find((opt) => opt.value === documentType) ?? DOC_TYPE_OPTIONS[0];
  const isBusinessDoc = Boolean(selectedDocOption.businessDoc);

  function validateStepOne(): boolean {
    const iso = issuingCountry.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(iso)) {
      setStepError("Enter a valid 2-letter ISO country code (for example GH, NG, KE, GB, or US).");
      return false;
    }
    if (legalName.trim().length < 2) {
      setStepError("Enter your full legal name exactly as it appears on the document.");
      return false;
    }
    if (documentNumber.trim().length < 4) {
      setStepError("Enter the full document number (minimum 4 characters).");
      return false;
    }
    setStepError(null);
    return true;
  }

  function handleContinueFromStepOne() {
    if (validateStepOne()) {
      setSubmitNotice(null);
      setSubmitError(null);
      setStep(2);
    }
  }

  function handleWizardStepClick(target: WizardStep) {
    if (target === step) return;
    if (target > 1 && !validateStepOne()) return;
    setStepError(null);
    setStep(target);
  }

  function handleFinalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validateStepOne()) {
      setStep(1);
      return;
    }
    setSubmitError(null);
    setSubmitNotice(null);
    submitMutation.mutate({
      documentType,
      issuingCountry: issuingCountry.trim().toUpperCase(),
      legalName: legalName.trim(),
      documentNumber: documentNumber.trim(),
      expiryDate: expiryDate || undefined,
      fileName: docEvidence?.fileName,
      fileMimeType: docEvidence?.fileMimeType,
      fileSizeBytes: docEvidence?.fileSizeBytes,
      fileSha256: docEvidence?.fileSha256,
    });
  }

  async function handleStepUpRevealVerified(proofToken: string) {
    if (!stepUpDocId) return;
    const docId = stepUpDocId;
    setStepUpDocId(null);
    setQueueError(null);
    try {
      const res = await securityPortalApi.revealIdentityDocument(
        docId,
        revealReason.trim() || "Compliance document match verification",
        proofToken
      );
      setRevealedMap((prev) => ({ ...prev, [docId]: res.revealedNumber }));
      setRevealReason("");
      setQueueNotice(
        "Full document number revealed temporarily. This access is recorded in the chained audit ledger."
      );
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : "Could not reveal document number.");
    }
  }

  const data = statusQuery.data;
  const activeLimits = data?.limits[limitCurrency];
  const countryLabel =
    SUPPORTED_COUNTRIES.find((c) => c.code === issuingCountry.toUpperCase())?.name ??
    issuingCountry.toUpperCase();

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Identity & Compliance"
        title="Live identity verification"
        description="Verify your identity with a live document scan and selfie check to unlock higher transfer limits and full compliance traceability."
        actions={
          data?.canReview ? (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setTab("submit")}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition ${
                  tab === "submit"
                    ? "bg-slate-900 text-white dark:bg-emerald-600"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                }`}
              >
                My verification
              </button>
              <button
                type="button"
                onClick={() => setTab("queue")}
                className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition ${
                  tab === "queue"
                    ? "bg-slate-900 text-white dark:bg-emerald-600"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
                }`}
              >
                Review queue
              </button>
            </div>
          ) : undefined
        }
      />

      {statusQuery.isError && (
        <div className="notice notice-error" role="alert">
          {statusQuery.error.message}
        </div>
      )}

      {/* Tier & Limits summary strip */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Verification tier</p>
          <p className="mt-1.5 font-['Plus_Jakarta_Sans',sans-serif] text-lg font-bold text-slate-900 dark:text-slate-50">
            {activeLimits?.label ?? (statusQuery.isPending ? "—" : "Unverified")}
          </p>
          <p className={`mt-1 text-xs font-medium capitalize ${STATUS_STYLES[data?.profile.status ?? "not_started"]}`}>
            {(data?.profile.status ?? "not_started").replaceAll("_", " ")}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Per-transfer limit</p>
            <select
              aria-label="Limit currency"
              value={limitCurrency}
              onChange={(e) => setLimitCurrency(e.target.value as "USD" | "GHS" | "EUR" | "GBP")}
              className="rounded border border-slate-200 bg-transparent px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:text-slate-300"
            >
              <option value="USD">USD</option>
              <option value="GHS">GHS</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
            </select>
          </div>
          <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {activeLimits ? `${formatMinorUnits(String(activeLimits.perTransactionMinor))} ${limitCurrency}` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Enforced server-side</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">24-hour outbound cap</p>
          <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {activeLimits ? `${formatMinorUnits(String(activeLimits.dailyOutboundMinor))} ${limitCurrency}` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Step-up above {activeLimits ? `${formatMinorUnits(String(activeLimits.stepUpThresholdMinor))} ${limitCurrency}` : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Verification mode</p>
          <p className="mt-1.5 font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
            {data?.provider.activeMode === "external_provider"
              ? `${data.provider.configuredProvider} live lookup`
              : "Compliance review queue"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {data?.encryptionConfigured ? "AES-256-GCM vault active" : "ENCRYPTION_KEY required"}
          </p>
        </div>
      </section>

      {data && !data.encryptionConfigured && (
        <div
          className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
          role="alert"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            <strong>Server encryption key needed before storing IDs</strong>
            <p className="mt-0.5">
              Set <span className="font-mono">ENCRYPTION_KEY</span> in your server environment to
              encrypt National ID, Passport, and Driver&apos;s License numbers at rest.
            </p>
          </div>
        </div>
      )}

      {tab === "submit" ? (
        <div className="space-y-6">
          {/* Guided 4-step Live Verification Wizard */}
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {/* Horizontal Stepper Header */}
            <div className="border-b border-slate-200 px-5 py-4 sm:px-6 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
                    Guided identity check
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Step {step} of 4 · Complete in under 2 minutes with your camera or document scan.
                  </p>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Encrypted in transit &amp; at rest
                </span>
              </div>

              <nav aria-label="Verification steps" className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {WIZARD_STEPS.map((item) => {
                  const isCurrent = item.id === step;
                  const isDone = item.id < step;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleWizardStepClick(item.id)}
                      className={`group flex items-start gap-2.5 border-b-2 pb-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-t-sm ${
                        isCurrent
                          ? "border-emerald-600 text-slate-900 dark:border-emerald-400 dark:text-slate-50"
                          : isDone
                            ? "border-emerald-600/40 text-slate-700 hover:border-emerald-600 dark:border-emerald-500/40 dark:text-slate-200"
                            : "border-slate-200 text-slate-400 hover:border-slate-300 dark:border-slate-800 dark:text-slate-500"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${
                          isDone
                            ? "bg-emerald-600 text-white"
                            : isCurrent
                              ? "bg-slate-900 text-white dark:bg-emerald-500 dark:text-slate-950"
                              : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {isDone ? <Check className="h-3 w-3" /> : item.id}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate">{item.title}</span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.subtitle}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Wizard Step Body */}
            <div className="p-5 sm:p-6">
              {submitNotice && (
                <div
                  role="status"
                  className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{submitNotice}</span>
                </div>
              )}

              {(stepError || submitError) && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>{stepError || submitError}</span>
                </div>
              )}

              {/* STEP 1: Country & ID Details */}
              {step === 1 && (
                <div className="mx-auto max-w-3xl space-y-6">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Select issuing country &amp; document type
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Choose a valid, unexpired government ID or business registration document.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="kyc-country"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Issuing country
                      </label>
                      <select
                        id="kyc-country"
                        value={useCustomCountry ? "__OTHER__" : issuingCountry}
                        onChange={(e) => {
                          if (e.target.value === "__OTHER__") {
                            setUseCustomCountry(true);
                          } else {
                            setUseCustomCountry(false);
                            setIssuingCountry(e.target.value);
                          }
                        }}
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {SUPPORTED_COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.name} ({c.code})
                          </option>
                        ))}
                        <option value="__OTHER__">Other country (ISO code)</option>
                      </select>
                    </div>

                    {useCustomCountry && (
                      <div>
                        <label
                          htmlFor="kyc-country-iso"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          2-letter ISO code
                        </label>
                        <input
                          id="kyc-country-iso"
                          type="text"
                          maxLength={2}
                          value={issuingCountry}
                          onChange={(e) => setIssuingCountry(e.target.value.toUpperCase())}
                          placeholder="US"
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm uppercase text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Document type
                    </span>
                    <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {DOC_TYPE_OPTIONS.map((opt) => {
                        const selected = opt.value === documentType;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setDocumentType(opt.value)}
                            className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                              selected
                                ? "border-emerald-600 bg-emerald-50/50 text-slate-900 dark:border-emerald-500 dark:bg-emerald-950/25 dark:text-slate-50"
                                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:border-slate-700"
                            }`}
                          >
                            <span
                              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                selected
                                  ? "bg-emerald-600 text-white"
                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              }`}
                            >
                              {renderDocIcon(opt.value)}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold leading-snug">
                                {opt.label}
                              </span>
                              <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                                {opt.hint}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="kyc-legal-name"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Full legal name (as printed on document)
                      </label>
                      <input
                        id="kyc-legal-name"
                        type="text"
                        required
                        value={legalName}
                        onChange={(e) => setLegalName(e.target.value)}
                        placeholder="e.g. Ama Mensah"
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="kyc-doc-number"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Document number
                      </label>
                      <input
                        id="kyc-doc-number"
                        type="text"
                        required
                        value={documentNumber}
                        onChange={(e) => setDocumentNumber(e.target.value)}
                        placeholder={
                          documentType === "passport"
                            ? "e.g. G1234567"
                            : documentType === "national_id"
                              ? "e.g. GHA-000000000-0"
                              : "Enter exact ID number"
                        }
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="kyc-expiry"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Expiry date {isBusinessDoc ? "(optional)" : ""}
                      </label>
                      <input
                        id="kyc-expiry"
                        type="date"
                        value={expiryDate}
                        onChange={(e) => setExpiryDate(e.target.value)}
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Masked after submission (last 4 characters only).
                    </p>
                    <button
                      type="button"
                      onClick={handleContinueFromStepOne}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                    >
                      Continue to scan
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2: Scan or Upload ID */}
              {step === 2 && (
                <div className="mx-auto max-w-3xl space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        <Camera className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        Capture {selectedDocOption.label}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        All four corners visible · Original document · No glare or blur · PNG, JPEG,
                        WebP, or PDF (max 10 MB)
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {countryLabel} · {maskPreviewNumber(documentNumber)}
                    </span>
                  </div>

                  <LiveCameraCapture
                    mode="document"
                    captured={docEvidence}
                    onCapture={setDocEvidence}
                    onClear={() => setDocEvidence(null)}
                    allowPdf={true}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Back
                    </button>

                    <div className="flex items-center gap-3">
                      {!docEvidence && (
                        <button
                          type="button"
                          onClick={() => setStep(3)}
                          className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          Continue without scan
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!docEvidence}
                        onClick={() => setStep(3)}
                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                      >
                        Continue to selfie check
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: Live Selfie / Liveness Check */}
              {step === 3 && (
                <div className="mx-auto max-w-3xl space-y-5">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <ScanFace className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Live selfie check {isBusinessDoc ? "(optional for business documents)" : ""}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Remove hats or sunglasses · Face well-lit front camera · 3-second guided capture
                    </p>
                  </div>

                  <LiveCameraCapture
                    mode="selfie"
                    captured={selfieEvidence}
                    onCapture={setSelfieEvidence}
                    onClear={() => setSelfieEvidence(null)}
                    allowPdf={false}
                  />

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Your browser checks lighting and image clarity locally. Automated facial match
                    and government ID lookups run automatically once Smile ID, Dojah, Persona, or
                    Onfido keys are connected; until then, submissions are verified by your
                    compliance review queue.
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Back
                    </button>

                    <div className="flex items-center gap-3">
                      {!selfieEvidence && (
                        <button
                          type="button"
                          onClick={() => setStep(4)}
                          className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          Skip for now
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setStep(4)}
                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                      >
                        Review submission
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4: Review & Submit */}
              {step === 4 && (
                <form onSubmit={handleFinalSubmit} className="mx-auto max-w-3xl space-y-6">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Review &amp; submit to encrypted vault
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Confirm your legal details match your document before submitting.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    <div className="grid grid-cols-1 gap-x-6 gap-y-3 p-4 sm:grid-cols-2">
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Document type
                        </span>
                        <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {selectedDocOption.label}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Issuing country
                        </span>
                        <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {countryLabel} ({issuingCountry.toUpperCase()})
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Full legal name
                        </span>
                        <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {legalName.trim() || "—"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Document number (masked)
                        </span>
                        <p className="mt-0.5 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100">
                          {maskPreviewNumber(documentNumber)}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Expiry date
                        </span>
                        <p className="mt-0.5 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100">
                          {expiryDate || "Not provided"}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Document checksum
                        </span>
                        <p className="mt-0.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                          {docEvidence
                            ? `SHA-256 ${docEvidence.fileSha256.slice(0, 16)}…`
                            : "Metadata only"}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                      <div>
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span>ID document scan</span>
                          <button
                            type="button"
                            onClick={() => setStep(2)}
                            className="text-emerald-700 hover:underline dark:text-emerald-400"
                          >
                            {docEvidence ? "Change" : "Add scan"}
                          </button>
                        </div>
                        {docEvidence ? (
                          <div className="mt-2 flex items-center gap-3">
                            {docEvidence.fileMimeType === "application/pdf" ? (
                              <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                                <FileText className="h-6 w-6 text-slate-500" />
                              </div>
                            ) : (
                              <img
                                src={docEvidence.previewUrl}
                                alt="Document preview"
                                className="h-16 w-24 shrink-0 rounded-lg border border-slate-200 bg-slate-950 object-cover dark:border-slate-700"
                              />
                            )}
                            <div className="min-w-0 text-xs text-slate-600 dark:text-slate-400">
                              <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {docEvidence.fileName}
                              </p>
                              <p className="mt-0.5">
                                {docEvidence.source === "camera" ? "Live camera" : "Uploaded"} ·{" "}
                                {Math.ceil(docEvidence.fileSizeBytes / 1024)} KB
                              </p>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            No file attached. You can still submit metadata for review.
                          </p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span>Live selfie check</span>
                          <button
                            type="button"
                            onClick={() => setStep(3)}
                            className="text-emerald-700 hover:underline dark:text-emerald-400"
                          >
                            {selfieEvidence ? "Retake" : "Take selfie"}
                          </button>
                        </div>
                        {selfieEvidence ? (
                          <div className="mt-2 flex items-center gap-3">
                            <img
                              src={selfieEvidence.previewUrl}
                              alt="Selfie preview"
                              className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 bg-slate-950 object-cover dark:border-slate-700"
                            />
                            <div className="min-w-0 text-xs text-slate-600 dark:text-slate-400">
                              <p className="font-medium text-slate-900 dark:text-slate-100">
                                {selfieEvidence.qualityOk ? "Quality check passed" : "Lighting warning"}
                              </p>
                              <p className="mt-0.5">
                                {selfieEvidence.source === "camera" ? "Live camera" : "Uploaded"} ·{" "}
                                {selfieEvidence.width}×{selfieEvidence.height}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            Skipped. Manual compliance review may request a selfie later.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      Your document number is encrypted immediately with AES-256-GCM, blind-hashed
                      for duplicate and watchlist checks, and permanently logged to your audit
                      ledger. Captured images remain in browser memory only during this session.
                    </span>
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Back
                    </button>

                    <button
                      type="submit"
                      disabled={submitMutation.isPending}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-55 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                    >
                      {submitMutation.isPending
                        ? "Encrypting & submitting…"
                        : "Submit verification"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>

          {/* Submitted Identity Records Table */}
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                Submitted identity records
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Every submission and decision is permanently chained to your audit ledger.
              </p>
            </div>
            {statusQuery.isPending ? (
              <div className="space-y-2 p-5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                ))}
              </div>
            ) : (data?.documents.length ?? 0) === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <FileCheck2 size={24} className="text-slate-400" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No documents submitted yet
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                  Complete the guided check above to submit your National ID, Passport,
                  Driver&apos;s License, or Business Registration and unlock higher transfer limits.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Document</th>
                      <th className="px-4 py-2.5 font-medium">Number</th>
                      <th className="px-4 py-2.5 font-medium">Expiry</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Integrity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data?.documents.map((doc) => (
                      <tr key={doc.id} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {doc.documentLabel}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {doc.legalName} · {doc.issuingCountry}
                          </div>
                        </td>
                        <td className="px-4 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {doc.maskedNumber}
                        </td>
                        <td className="px-4 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {doc.expiryDate ?? "—"}
                          {doc.expiresSoon && (
                            <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-600">
                              Expiring soon
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <span className={`font-medium capitalize ${STATUS_STYLES[doc.status] ?? ""}`}>
                            {doc.status.replaceAll("_", " ")}
                          </span>
                          {(doc.duplicateFlag || doc.watchlistFlag) && (
                            <div className="mt-0.5 flex items-center gap-1 text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                              <ShieldAlert size={11} />
                              {doc.watchlistFlag ? "Watchlist match" : "Duplicate ID"}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                          {doc.fileSha256 ? doc.fileSha256.slice(0, 10) : "metadata"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                  Compliance review queue
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Unmasking an ID number requires step-up verification and logs a permanent reason.
                </p>
              </div>
              <select
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value)}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">All statuses</option>
                <option value="submitted">Submitted</option>
                <option value="under_review">Under review</option>
                <option value="additional_info_required">Info requested</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

            {queueNotice && (
              <div className="border-b border-emerald-200 bg-emerald-50 px-5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                {queueNotice}
              </div>
            )}
            {queueError && (
              <div
                className="border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
                role="alert"
              >
                {queueError}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Applicant</th>
                    <th className="px-4 py-2.5 font-medium">Document</th>
                    <th className="px-4 py-2.5 font-medium">ID Number</th>
                    <th className="px-4 py-2.5 font-medium">Flags</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {queueQuery.isPending ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        Loading review queue…
                      </td>
                    </tr>
                  ) : (queueQuery.data?.queue.length ?? 0) === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No verification submissions match this filter.
                      </td>
                    </tr>
                  ) : (
                    queueQuery.data?.queue.map((doc) => {
                      const revealed = revealedMap[doc.id];
                      return (
                        <tr key={doc.id} className="h-12 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {doc.legalName}
                            </div>
                            <div className="text-[11px] text-slate-500">{doc.submittedByEmail}</div>
                          </td>
                          <td className="px-4 py-2">
                            {doc.documentLabel} ({doc.issuingCountry})
                          </td>
                          <td className="px-4 py-2 font-mono tabular-nums">
                            {revealed ?? doc.maskedNumber}
                          </td>
                          <td className="px-4 py-2">
                            {doc.watchlistFlag && (
                              <span className="mr-2 font-semibold text-rose-600">Watchlist</span>
                            )}
                            {doc.duplicateFlag && (
                              <span className="font-semibold text-amber-600">Duplicate</span>
                            )}
                            {!doc.watchlistFlag && !doc.duplicateFlag && (
                              <span className="text-slate-400">Clear</span>
                            )}
                          </td>
                          <td className={`px-4 py-2 font-medium capitalize ${STATUS_STYLES[doc.status] ?? ""}`}>
                            {doc.status.replaceAll("_", " ")}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {revealed ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedMap((prev) => {
                                      const next = { ...prev };
                                      delete next[doc.id];
                                      return next;
                                    })
                                  }
                                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                                >
                                  <EyeOff size={12} /> Mask
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setStepUpDocId(doc.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] font-medium text-slate-700 hover:border-emerald-500 dark:border-slate-700 dark:text-slate-200"
                                >
                                  <Eye size={12} /> Reveal
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedDoc(doc)}
                                className="h-7 rounded bg-slate-900 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                              >
                                Decide
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedDoc && (
            <div className="rounded-xl border border-slate-300 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                    Decision for {selectedDoc.legalName} ({selectedDoc.maskedNumber})
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedDoc.documentLabel} · Submitted by {selectedDoc.submittedByEmail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDoc(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tier on approval
                  </label>
                  <select
                    value={reviewTier}
                    onChange={(e) =>
                      setReviewTier(e.target.value as "basic" | "verified_id" | "full_business")
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="basic">Basic Verification</option>
                    <option value="verified_id">Verified ID</option>
                    <option value="full_business">Full Business KYB</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Audit decision note
                  </label>
                  <input
                    type="text"
                    value={reviewReason}
                    onChange={(e) => setReviewReason(e.target.value)}
                    placeholder="Document matches legal entity details"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    reviewMutation.mutate({ docId: selectedDoc.id, decision: "approved" })
                  }
                  disabled={reviewMutation.isPending}
                  className="h-9 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Approve &amp; apply tier
                </button>
                <button
                  type="button"
                  onClick={() =>
                    reviewMutation.mutate({
                      docId: selectedDoc.id,
                      decision: "additional_info_required",
                    })
                  }
                  disabled={reviewMutation.isPending}
                  className="h-9 rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  Request info
                </button>
                <button
                  type="button"
                  onClick={() =>
                    reviewMutation.mutate({ docId: selectedDoc.id, decision: "rejected" })
                  }
                  disabled={reviewMutation.isPending}
                  className="h-9 rounded-lg border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
                >
                  Reject
                </button>
              </div>
            </div>
          )}

          {/* Blind-Hash Watchlist Entry */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              watchlistMutation.mutate({
                issuingCountry: wlCountry.toUpperCase(),
                documentNumber: wlNumber,
                label: wlLabel,
                reason: wlReason,
              });
            }}
            className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
              Add blind-hash watchlist ID
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Only a keyed HMAC-SHA256 hash is stored—never the plaintext ID number.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-5">
              <input
                maxLength={2}
                required
                value={wlCountry}
                onChange={(e) => setWlCountry(e.target.value.toUpperCase())}
                placeholder="GH"
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs uppercase dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                value={wlNumber}
                onChange={(e) => setWlNumber(e.target.value)}
                placeholder="Document number"
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                value={wlLabel}
                onChange={(e) => setWlLabel(e.target.value)}
                placeholder="Case label"
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                value={wlReason}
                onChange={(e) => setWlReason(e.target.value)}
                placeholder="Reason for hold"
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={watchlistMutation.isPending}
                className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
              >
                Add to watchlist
              </button>
            </div>
          </form>
        </div>
      )}

      <StepUpModal
        open={Boolean(stepUpDocId)}
        actionType="identity_reveal"
        actionLabel="Reveal full encrypted identity document number (logged to audit chain)"
        targetId={stepUpDocId}
        mfaEnabled={Boolean(secOverviewQuery.data?.mfaEnabled)}
        onClose={() => setStepUpDocId(null)}
        onVerified={(token) => void handleStepUpRevealVerified(token)}
      />
    </div>
  );
}
