import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitCompareArrows,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatMinorUnits } from "../../format";
import {
  operationsPortalApi,
  type AuditAnchorBundle,
  type ComplianceScreenResult,
} from "../../operations-api";
import { usePortalSession } from "../../session-context";

type Tab = "integrity" | "reconciliation" | "queues" | "screening";

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function OperationsCenterPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("integrity");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [latestAnchor, setLatestAnchor] = useState<AuditAnchorBundle | null>(null);

  // Compliance screening inputs
  const [screenEmail, setScreenEmail] = useState("");
  const [screenCountry, setScreenCountry] = useState("");
  const [screenDocCountry, setScreenDocCountry] = useState("");
  const [screenDocNumber, setScreenDocNumber] = useState("");
  const [screenResult, setScreenResult] = useState<ComplianceScreenResult | null>(null);

  // Watchlist form inputs
  const [wlCountry, setWlCountry] = useState("");
  const [wlDocNumber, setWlDocNumber] = useState("");
  const [wlLabel, setWlLabel] = useState("");
  const [wlReason, setWlReason] = useState("");

  const canReconWrite = session.scopes.includes("reconciliation:write");
  const canOpsRead = session.scopes.includes("operations:read");
  const canWebhooksRead = session.scopes.includes("webhooks:read");
  const canWebhooksWrite = session.scopes.includes("webhooks:write");
  const canIdentityReview = session.scopes.includes("identity:review");
  const canIdentityRead = session.scopes.includes("identity:read");
  const canTraceRead = session.scopes.includes("trace:read");

  const overviewQuery = useQuery({
    queryKey: ["operations-overview"],
    queryFn: operationsPortalApi.getOverview,
    retry: false,
  });

  const reconQuery = useQuery({
    queryKey: ["operations-reconciliations", statusFilter],
    queryFn: () => operationsPortalApi.getReconciliations(statusFilter),
    enabled: tab === "reconciliation",
    retry: false,
  });

  const outboxQuery = useQuery({
    queryKey: ["operations-outbox"],
    queryFn: operationsPortalApi.getOutbox,
    enabled: tab === "queues" && canOpsRead,
    retry: false,
  });

  const webhookQuery = useQuery({
    queryKey: ["operations-webhooks-dlq"],
    queryFn: operationsPortalApi.getWebhookDeadLetters,
    enabled: tab === "queues" && canWebhooksRead,
    retry: false,
  });

  const watchlistQuery = useQuery({
    queryKey: ["operations-watchlist"],
    queryFn: operationsPortalApi.getWatchlist,
    enabled: tab === "screening" && canIdentityReview,
    retry: false,
  });

  const runReconMutation = useMutation({
    mutationFn: () => operationsPortalApi.runReconciliation(50),
    onSuccess: (summary) => {
      setFeedback({
        kind: summary.mismatched > 0 ? "error" : "success",
        text: `Reconciliation complete (${summary.runId}): ${summary.matched} matched, ${summary.mismatched} mismatched across ${summary.totalChecked} transaction(s).`,
      });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["operations-reconciliations"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Reconciliation failed." }),
  });

  const replayOutboxMutation = useMutation({
    mutationFn: operationsPortalApi.replayOutbox,
    onSuccess: () => {
      setFeedback({ kind: "success", text: "Outbox event re-queued for delivery." });
      void queryClient.invalidateQueries({ queryKey: ["operations-outbox"] });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Replay failed." }),
  });

  const replayWebhookMutation = useMutation({
    mutationFn: operationsPortalApi.replayWebhook,
    onSuccess: () => {
      setFeedback({ kind: "success", text: "Webhook delivery re-queued for retry." });
      void queryClient.invalidateQueries({ queryKey: ["operations-webhooks-dlq"] });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Webhook replay failed." }),
  });

  const anchorMutation = useMutation({
    mutationFn: operationsPortalApi.generateAuditAnchor,
    onSuccess: ({ anchor }) => {
      setLatestAnchor(anchor);
      downloadJsonFile(`smartpay-audit-anchor-seq-${anchor.latestSeq ?? 0}.json`, anchor);
      setFeedback({
        kind: "success",
        text: anchor.signed
          ? "Generated HMAC-SHA256 signed audit anchor bundle."
          : "Generated SHA-256 rooted audit anchor bundle (set ENCRYPTION_KEY to enable HMAC signing).",
      });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Anchor generation failed." }),
  });

  const screenMutation = useMutation({
    mutationFn: operationsPortalApi.screenCompliance,
    onSuccess: (result) => {
      setScreenResult(result);
      setFeedback(null);
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Screening failed." }),
  });

  const addWatchlistMutation = useMutation({
    mutationFn: operationsPortalApi.addWatchlist,
    onSuccess: () => {
      setWlCountry("");
      setWlDocNumber("");
      setWlLabel("");
      setWlReason("");
      setFeedback({ kind: "success", text: "Blind-hashed watchlist entry added." });
      void queryClient.invalidateQueries({ queryKey: ["operations-watchlist"] });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not add watchlist entry." }),
  });

  const removeWatchlistMutation = useMutation({
    mutationFn: operationsPortalApi.removeWatchlist,
    onSuccess: () => {
      setFeedback({ kind: "success", text: "Watchlist entry removed." });
      void queryClient.invalidateQueries({ queryKey: ["operations-watchlist"] });
      void queryClient.invalidateQueries({ queryKey: ["operations-overview"] });
    },
    onError: (err) =>
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not remove entry." }),
  });

  function handleScreenSubmit(e: FormEvent) {
    e.preventDefault();
    screenMutation.mutate({
      email: screenEmail.trim() || undefined,
      country: screenCountry.trim().toUpperCase() || undefined,
      issuingCountry: screenDocCountry.trim().toUpperCase() || undefined,
      documentNumber: screenDocNumber.trim() || undefined,
    });
  }

  function handleWatchlistSubmit(e: FormEvent) {
    e.preventDefault();
    addWatchlistMutation.mutate({
      issuingCountry: wlCountry.trim().toUpperCase(),
      documentNumber: wlDocNumber.trim(),
      label: wlLabel.trim(),
      reason: wlReason.trim(),
    });
  }

  const overview = overviewQuery.data;

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Reliability & Compliance"
        title="Operations & Integrity Center"
        description="Live double-entry ledger proofs, automated internal reconciliation, event/webhook replay queues, blind-hashed watchlist screening, and archival audit anchors."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReconWrite && (
              <button
                type="button"
                onClick={() => runReconMutation.mutate()}
                disabled={runReconMutation.isPending}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play size={13} />
                {runReconMutation.isPending ? "Reconciling…" : "Run ledger reconciliation"}
              </button>
            )}
            {canTraceRead && (
              <button
                type="button"
                onClick={() => anchorMutation.mutate()}
                disabled={anchorMutation.isPending}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Download size={13} />
                {anchorMutation.isPending ? "Anchoring…" : "Export audit anchor"}
              </button>
            )}
          </div>
        }
      />

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs ${
            feedback.kind === "error"
              ? "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
              : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
          }`}
        >
          {feedback.kind === "error" ? (
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Navigation tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {(
          [
            { id: "integrity", label: "Readiness & Ledger Proof" },
            { id: "reconciliation", label: "Auto-Reconciliation" },
            { id: "queues", label: "Outbox & Webhook Replay" },
            { id: "screening", label: "AML Watchlist & Screening" },
          ] as Array<{ id: Tab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === item.id
                ? "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {overviewQuery.isPending && (
        <div className="table-state" role="status">Checking live ledger integrity and queues…</div>
      )}
      {overviewQuery.isError && (
        <div className="notice notice-error" role="alert">
          {overviewQuery.error instanceof Error ? overviewQuery.error.message : "Could not load overview."}
        </div>
      )}

      {tab === "integrity" && overview && (
        <div className="space-y-6">
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Integration readiness</p>
              <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {overview.readinessScore}%
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Live env checks (fallback counts 50%)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Double-entry ledger</p>
              <p
                className={`mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold ${
                  overview.ledgerProofs.allPaymentLedgersBalanced
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {overview.ledgerProofs.allPaymentLedgersBalanced ? "Balanced" : "Mismatch"}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {overview.ledgerProofs.paymentLedger.length} active currency ledger(s)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Audit hash chain</p>
              <p
                className={`mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold ${
                  overview.auditChain.verified
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {overview.auditChain.verified ? "Intact" : "Alert"}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {overview.auditChain.totalChecked} chained event(s) · seq #{overview.auditChain.latestSeq ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Actionable queues</p>
              <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {overview.queues.mismatchedReconciliations +
                  overview.queues.failedOutbox +
                  overview.queues.failedWebhooks +
                  overview.queues.openRiskReviews +
                  overview.queues.pendingApprovals}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {overview.queues.staleApiKeys} stale key(s) · {overview.queues.expiringKycDocs30d} expiring ID(s)
              </p>
            </div>
          </section>

          {latestAnchor && (
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-slate-900 dark:text-slate-100">
                  Latest exported anchor ({latestAnchor.signatureAlgorithm})
                </strong>
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  Digest: {latestAnchor.digestSha256.slice(0, 24)}…
                </span>
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-400">
                Store this JSON bundle in immutable external storage (e.g., object-lock bucket or SIEM) to prove database logs were not altered retroactively.
              </p>
            </section>
          )}

          {/* Double-entry currency proof table */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Payment double-entry ledger proof
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Debits must strictly equal credits per currency
              </span>
            </div>
            {overview.ledgerProofs.paymentLedger.length === 0 ? (
              <div className="table-state">No payment ledger postings recorded yet.</div>
            ) : (
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Currency</th>
                      <th>Postings</th>
                      <th>Total Debits</th>
                      <th>Total Credits</th>
                      <th>Variance</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.ledgerProofs.paymentLedger.map((row) => (
                      <tr key={row.currency}>
                        <td><strong>{row.currency}</strong></td>
                        <td className="tabular-nums">{row.postingCount}</td>
                        <td className="tabular-nums">{formatMinorUnits(row.totalDebitMinor)}</td>
                        <td className="tabular-nums">{formatMinorUnits(row.totalCreditMinor)}</td>
                        <td className="tabular-nums">{formatMinorUnits(row.differenceMinor)}</td>
                        <td>
                          {row.balanced ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 size={13} /> Balanced
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
                              <XCircle size={13} /> Imbalanced
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Live environment readiness matrix */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Production infrastructure & integration status
              </h2>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {overview.readinessChecks.map((check) => (
                <div
                  key={check.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{check.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{check.detail}</div>
                  </div>
                  <span
                    className={`text-xs font-semibold uppercase tracking-wide ${
                      check.status === "configured"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : check.status === "fallback"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {check.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "reconciliation" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <GitCompareArrows size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <p>
                Batch reconciliation verifies that every captured transaction in Cloud SQL has balanced, matching double-entry ledger postings. External bank/processor payout matching activates once live provider credentials are configured.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter reconciliation status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-input h-9 text-xs"
              >
                <option value="all">All statuses</option>
                <option value="matched">Matched</option>
                <option value="mismatched">Mismatched</option>
                <option value="pending_evidence">Pending evidence</option>
              </select>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {reconQuery.isPending ? (
              <div className="table-state">Loading reconciliation records…</div>
            ) : reconQuery.isError ? (
              <div className="table-state table-error">{reconQuery.error.message}</div>
            ) : (reconQuery.data?.records ?? []).length === 0 ? (
              <div className="table-state">
                No reconciliation records yet. Run a ledger reconciliation batch above.
              </div>
            ) : (
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Transaction</th>
                      <th>Expected</th>
                      <th>Ledger / Actual</th>
                      <th>Status</th>
                      <th>Source</th>
                      <th>Checked</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconQuery.data!.records.map((rec) => (
                      <tr key={rec.id}>
                        <td className="font-mono text-xs">{rec.transactionId}</td>
                        <td className="tabular-nums">
                          {formatMinorUnits(rec.expectedAmountMinor)} {rec.currency}
                          <small className="block text-slate-500">{rec.expectedStatus}</small>
                        </td>
                        <td className="tabular-nums">
                          {formatMinorUnits(rec.actualAmountMinor)} {rec.currency}
                          <small className="block text-slate-500">{rec.actualStatus}</small>
                        </td>
                        <td>
                          <span
                            className={`text-xs font-semibold capitalize ${
                              rec.status === "matched"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : rec.status === "mismatched"
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            {rec.status.replaceAll("_", " ")}
                          </span>
                        </td>
                        <td className="font-mono text-xs">{rec.evidenceSource}</td>
                        <td className="text-xs tabular-nums">{formatDateTime(rec.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "queues" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Outbox events queue
              </h2>
            </div>
            {!canOpsRead ? (
              <div className="table-state">Requires operations read permission.</div>
            ) : outboxQuery.isPending ? (
              <div className="table-state">Loading outbox events…</div>
            ) : (outboxQuery.data?.events ?? []).length === 0 ? (
              <div className="table-state">No outbox events queued.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {outboxQuery.data!.events.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{ev.topic}</div>
                      <div className="truncate font-mono text-slate-500">{ev.id} · {ev.status} ({ev.attempts} tries)</div>
                      <div className="text-slate-400">{formatDateTime(ev.createdAt)}</div>
                    </div>
                    {canWebhooksWrite && (
                      <button
                        type="button"
                        onClick={() => replayOutboxMutation.mutate(ev.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <RefreshCw size={12} /> Replay
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pending & failed webhook deliveries
              </h2>
            </div>
            {!canWebhooksRead ? (
              <div className="table-state">Requires webhook read permission.</div>
            ) : webhookQuery.isPending ? (
              <div className="table-state">Loading webhook queue…</div>
            ) : (webhookQuery.data?.deliveries ?? []).length === 0 ? (
              <div className="table-state">No failed or pending webhook deliveries.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {webhookQuery.data!.deliveries.map((del) => (
                  <div key={del.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{del.eventType}</div>
                      <div className="truncate font-mono text-slate-500">{del.endpointUrl}</div>
                      <div className="text-rose-600 dark:text-rose-400">
                        {del.status} · attempts: {del.attempts}
                        {del.lastError ? ` · ${del.lastError}` : ""}
                      </div>
                    </div>
                    {canWebhooksWrite && (
                      <button
                        type="button"
                        onClick={() => replayWebhookMutation.mutate(del.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <RefreshCw size={12} /> Retry
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "screening" && (
        <div className="space-y-6">
          {/* Instant Compliance Screener */}
          {canIdentityRead && (
            <form
              onSubmit={handleScreenSubmit}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center gap-2">
                <Search size={16} className="text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Instant compliance & watchlist screen
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Customer email
                  <input
                    className="text-input"
                    type="email"
                    placeholder="user@domain.com"
                    value={screenEmail}
                    onChange={(e) => setScreenEmail(e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Country (ISO 2-letter)
                  <input
                    className="text-input uppercase"
                    maxLength={2}
                    placeholder="GH"
                    value={screenCountry}
                    onChange={(e) => setScreenCountry(e.target.value.toUpperCase())}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  ID issuing country
                  <input
                    className="text-input uppercase"
                    maxLength={2}
                    placeholder="GH"
                    value={screenDocCountry}
                    onChange={(e) => setScreenDocCountry(e.target.value.toUpperCase())}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  ID / Passport number
                  <input
                    className="text-input"
                    placeholder="GHA-..."
                    value={screenDocNumber}
                    onChange={(e) => setScreenDocNumber(e.target.value)}
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  Identifiers are normalized and matched via blind hash without exposing raw IDs.
                </span>
                <button
                  type="submit"
                  disabled={screenMutation.isPending}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <ShieldCheck size={14} />
                  {screenMutation.isPending ? "Screening…" : "Run screen"}
                </button>
              </div>
              {screenResult && (
                <div
                  role="status"
                  className={`rounded-lg border p-3.5 text-xs ${
                    screenResult.decision === "blocked"
                      ? "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
                      : screenResult.decision === "review"
                        ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
                        : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
                  }`}
                >
                  <strong className="uppercase">Decision: {screenResult.decision}</strong> ·{" "}
                  {screenResult.hitCount} match(es)
                  {screenResult.hits.length > 0 && (
                    <ul className="mt-2 list-disc space-y-1 pl-4">
                      {screenResult.hits.map((hit, idx) => (
                        <li key={`${hit.referenceId}-${idx}`}>{hit.detail}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </form>
          )}

          {/* Blind-hashed watchlist management */}
          {canIdentityReview ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.3fr]">
              <form
                onSubmit={handleWatchlistSubmit}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center gap-2">
                  <ShieldAlert size={16} className="text-amber-600 dark:text-amber-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Add blind-hashed watchlist ID
                  </h2>
                </div>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Issuing country (ISO 2-letter) *
                  <input
                    className="text-input uppercase"
                    maxLength={2}
                    required
                    value={wlCountry}
                    onChange={(e) => setWlCountry(e.target.value.toUpperCase())}
                    placeholder="GH"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Document number *
                  <input
                    className="text-input"
                    required
                    minLength={4}
                    value={wlDocNumber}
                    onChange={(e) => setWlDocNumber(e.target.value)}
                    placeholder="Stored only as blind hash"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Category / label *
                  <input
                    className="text-input"
                    required
                    value={wlLabel}
                    onChange={(e) => setWlLabel(e.target.value)}
                    placeholder="e.g. Sanctions Hold or Internal Block"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Reason *
                  <input
                    className="text-input"
                    required
                    value={wlReason}
                    onChange={(e) => setWlReason(e.target.value)}
                    placeholder="Documented compliance rationale"
                  />
                </label>
                <button
                  type="submit"
                  disabled={addWatchlistMutation.isPending}
                  className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                >
                  {addWatchlistMutation.isPending ? "Hashing & saving…" : "Add to watchlist"}
                </button>
              </form>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Active watchlist hashes ({watchlistQuery.data?.entries.length ?? 0})
                  </h2>
                </div>
                {watchlistQuery.isPending ? (
                  <div className="table-state">Loading watchlist entries…</div>
                ) : (watchlistQuery.data?.entries ?? []).length === 0 ? (
                  <div className="table-state">No watchlist hashes added yet.</div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {watchlistQuery.data!.entries.map((entry) => (
                      <div key={entry.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{entry.label}</div>
                          <div className="text-slate-600 dark:text-slate-300">{entry.reason}</div>
                          <div className="mt-0.5 font-mono text-slate-400">
                            hash:{entry.hashPreview}… · by {entry.addedByEmail}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${entry.label}`}
                          onClick={() => removeWatchlistMutation.mutate(entry.id)}
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div className="notice notice-info" role="status">
              Only owners and administrators with identity review permission can modify watchlist entries.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
