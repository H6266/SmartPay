import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCheck2,
  Lock,
  ShieldAlert,
  Upload,
} from "lucide-react";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { StepUpModal } from "../../components/security/StepUpModal";
import { formatMinorUnits } from "../../format";
import {
  securityPortalApi,
  type KycDocumentRecord,
  type KycDocumentType,
} from "../../security-api";

const DOC_TYPE_OPTIONS: Array<{ value: KycDocumentType; label: string }> = [
  { value: "national_id", label: "National ID / Ghana Card" },
  { value: "passport", label: "Passport" },
  { value: "drivers_license", label: "Driver's License" },
  { value: "business_registration", label: "Business Registration" },
  { value: "tax_id", label: "Tax Identification (TIN)" },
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

async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function IdentityVerificationPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"submit" | "queue">("submit");
  const [limitCurrency, setLimitCurrency] = useState<"USD" | "GHS" | "EUR" | "GBP">("USD");

  // Submission form state
  const [documentType, setDocumentType] = useState<KycDocumentType>("national_id");
  const [issuingCountry, setIssuingCountry] = useState("GH");
  const [legalName, setLegalName] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [fileMeta, setFileMeta] = useState<{
    fileName: string;
    fileMimeType: string;
    fileSizeBytes: number;
    fileSha256: string;
  } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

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
      setSubmitNotice(
        `Submitted ${res.document.documentLabel} (${res.document.maskedNumber}) to the encrypted vault.`
      );
      setDocumentNumber("");
      setFileMeta(null);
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
    onError: (err) => setQueueError(err instanceof Error ? err.message : "Failed to add watchlist entry."),
  });

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) {
      setFileMeta(null);
      return;
    }
    const allowed = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
    if (!allowed.has(file.type)) {
      setFileError("Accepted formats: PDF, PNG, JPEG, or WebP.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setFileError("Maximum evidence file size is 10 MB.");
      return;
    }
    const fileSha256 = await computeFileSha256(file);
    setFileMeta({
      fileName: file.name,
      fileMimeType: file.type,
      fileSizeBytes: file.size,
      fileSha256,
    });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitNotice(null);
    submitMutation.mutate({
      documentType,
      issuingCountry: issuingCountry.trim().toUpperCase(),
      legalName: legalName.trim(),
      documentNumber: documentNumber.trim(),
      expiryDate: expiryDate || undefined,
      fileName: fileMeta?.fileName,
      fileMimeType: fileMeta?.fileMimeType,
      fileSizeBytes: fileMeta?.fileSizeBytes,
      fileSha256: fileMeta?.fileSha256,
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
      setQueueNotice("Full document number revealed temporarily. This access is recorded in the chained audit ledger.");
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : "Could not reveal document number.");
    }
  }

  const data = statusQuery.data;
  const activeLimits = data?.limits[limitCurrency];

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Identity & Compliance"
        title="Official identity verification"
        description="Submit encrypted National ID, Passport, Driver's License, or Business KYB documents to raise transfer limits and unlock full traceability."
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
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200" role="alert">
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

      {data?.provider.activeMode === "manual_review" && (
        <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <Lock size={15} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <strong className="text-slate-900 dark:text-slate-100">Manual compliance verification active.</strong>{" "}
            Documents are encrypted at rest, blind-hashed for duplicate/watchlist screening, and
            masked in normal views. Connect Smile ID, Dojah, Persona, or Onfido environment keys
            when you are ready for automated government registry lookups.
          </div>
        </div>
      )}

      {tab === "submit" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Submit official document
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Full numbers are encrypted immediately and displayed masked (last 4 characters only).
            </p>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Document type
                  </label>
                  <select
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value as KycDocumentType)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {DOC_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Issuing country (ISO)
                  </label>
                  <input
                    type="text"
                    maxLength={2}
                    required
                    value={issuingCountry}
                    onChange={(e) => setIssuingCountry(e.target.value.toUpperCase())}
                    placeholder="GH"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs uppercase text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full legal name on document
                </label>
                <input
                  type="text"
                  required
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="Exact legal name"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Document number
                  </label>
                  <input
                    type="text"
                    required
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    placeholder="GHA-000000000-0"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Expiry date
                  </label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Evidence file (PDF / PNG / JPEG / WebP, max 10 MB)
                </label>
                <label className="mt-1 flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 hover:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <Upload size={14} className="shrink-0" />
                    {fileMeta ? fileMeta.fileName : "Choose scan or PDF (SHA-256 verified locally)"}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleFileSelect(e)}
                    className="sr-only"
                  />
                </label>
                {fileMeta && (
                  <p className="mt-1 font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                    SHA-256: {fileMeta.fileSha256.slice(0, 20)}… ({Math.ceil(fileMeta.fileSizeBytes / 1024)} KB)
                  </p>
                )}
                {fileError && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{fileError}</p>}
              </div>

              {submitError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
                  {submitError}
                </p>
              )}
              {submitNotice && (
                <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400" role="status">
                  <CheckCircle2 size={14} /> {submitNotice}
                </p>
              )}

              <button
                type="submit"
                disabled={submitMutation.isPending}
                className="h-9 w-full rounded-lg bg-emerald-600 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                {submitMutation.isPending ? "Encrypting & submitting…" : "Submit to encrypted vault"}
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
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
                  Submit a National ID, Passport, Driver&apos;s License, or Business Registration on
                  the left to unlock higher transfer limits.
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
              <div className="border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300" role="alert">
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
                            <div className="font-medium text-slate-900 dark:text-slate-100">{doc.legalName}</div>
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
                    onChange={(e) => setReviewTier(e.target.value as "basic" | "verified_id" | "full_business")}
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
                  onClick={() => reviewMutation.mutate({ docId: selectedDoc.id, decision: "approved" })}
                  disabled={reviewMutation.isPending}
                  className="h-9 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Approve &amp; apply tier
                </button>
                <button
                  type="button"
                  onClick={() =>
                    reviewMutation.mutate({ docId: selectedDoc.id, decision: "additional_info_required" })
                  }
                  disabled={reviewMutation.isPending}
                  className="h-9 rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  Request info
                </button>
                <button
                  type="button"
                  onClick={() => reviewMutation.mutate({ docId: selectedDoc.id, decision: "rejected" })}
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
