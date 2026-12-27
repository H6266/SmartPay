import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import {
  securityPortalApi,
  type ChainVerificationResponse,
} from "../../security-api";

const CATEGORIES = [
  "all",
  "audit",
  "auth",
  "session",
  "identity",
  "transaction",
  "transfer",
  "approval",
  "risk",
  "beneficiary",
  "ledger",
] as const;

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(date);
}

export default function TraceabilityExplorerPage() {
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [chainResult, setChainResult] = useState<ChainVerificationResponse | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const timelineQuery = useQuery({
    queryKey: ["trace-timeline", appliedQuery],
    queryFn: () => securityPortalApi.getTimeline({ q: appliedQuery }),
    retry: false,
  });

  const verifyMutation = useMutation({
    mutationFn: securityPortalApi.verifyChain,
    onSuccess: (res) => setChainResult(res.verification),
  });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setAppliedQuery(searchInput.trim());
  }

  async function handleExport(format: "csv" | "json") {
    setExportError(null);
    try {
      await securityPortalApi.downloadExport(format, appliedQuery);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed.");
    }
  }

  const entries = (timelineQuery.data?.entries ?? []).filter((item) =>
    categoryFilter === "all" ? true : item.category === categoryFilter
  );

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Forensics & Audit Ledger"
        title="User & transaction traceability"
        description="Search every linked user, device, IP address, KYC check, transfer, approval, fraud evaluation, and hash-chained audit record in one timeline."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => verifyMutation.mutate()}
              disabled={verifyMutation.isPending}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <ShieldCheck size={14} />
              {verifyMutation.isPending ? "Verifying chain…" : "Verify chain integrity"}
            </button>
            <button
              type="button"
              onClick={() => void handleExport("csv")}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Download size={13} /> CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExport("json")}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Download size={13} /> JSON
            </button>
          </div>
        }
      />

      {chainResult && (
        <div
          className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 text-xs ${
            chainResult.verified
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
          }`}
          role="status"
        >
          <div className="flex items-start gap-2.5">
            {chainResult.verified ? (
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            )}
            <div>
              <strong>
                {chainResult.verified
                  ? `Hash chain intact — ${chainResult.totalChecked.toLocaleString()} chained event(s) verified`
                  : `Integrity anomaly detected at sequence #${chainResult.firstBrokenSeq}`}
              </strong>
              <p className="mt-0.5 font-mono text-[11px] opacity-85">
                Latest hash: {chainResult.latestHash ? `${chainResult.latestHash.slice(0, 24)}…` : "genesis"} ·
                Legacy unchained rows: {chainResult.legacyUnchainedCount}
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] tabular-nums opacity-80">
            Checked {formatDateTime(chainResult.checkedAt)}
          </span>
        </div>
      )}

      {(timelineQuery.isError || verifyMutation.isError || exportError) && (
        <div className="notice notice-error" role="alert">
          {exportError ||
            (verifyMutation.error instanceof Error ? verifyMutation.error.message : "") ||
            (timelineQuery.error instanceof Error ? timelineQuery.error.message : "")}
        </div>
      )}

      {/* Search & Filter Bar */}
      <form
        onSubmit={handleSearch}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="relative min-w-[240px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by email, user ID, IP address, correlation ID, tx/transfer ref, or masked ID…"
            className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by event category"
          className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs capitalize text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat === "all" ? "All categories" : cat}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
        >
          Trace
        </button>
      </form>

      {/* Unified Chronological Timeline Grid */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Unified event timeline
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            {entries.length} event(s)
          </span>
        </div>

        {timelineQuery.isPending ? (
          <div className="space-y-2 p-5">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No matching traceability events
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing your filter or searching with another email, IP, transaction ID, or correlation ID.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 font-medium">Event &amp; Summary</th>
                  <th className="px-4 py-2.5 font-medium">Actor / IP</th>
                  <th className="px-4 py-2.5 font-medium">Ref / Correlation</th>
                  <th className="px-4 py-2.5 font-medium">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {entries.map((entry) => (
                  <tr key={`${entry.category}-${entry.id}`} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] tabular-nums text-slate-500">
                      {formatDateTime(entry.timestamp)}
                    </td>
                    <td className="px-4 py-2 font-medium capitalize text-slate-700 dark:text-slate-300">
                      {entry.category}
                    </td>
                    <td className="max-w-md px-4 py-2">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{entry.title}</div>
                      <div className="truncate text-[11px] text-slate-500">{entry.summary}</div>
                    </td>
                    <td className="px-4 py-2">
                      <div className="text-slate-700 dark:text-slate-300">{entry.actor ?? "—"}</div>
                      {entry.actorIp && (
                        <div className="font-mono text-[10.5px] tabular-nums text-slate-500">
                          {entry.actorIp}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                      <div>{entry.referenceId ? entry.referenceId.slice(0, 16) : "—"}</div>
                      {entry.correlationId && (
                        <div className="text-[10.5px] text-slate-400">
                          {entry.correlationId.slice(0, 16)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                      {entry.hashPreview ?? entry.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
