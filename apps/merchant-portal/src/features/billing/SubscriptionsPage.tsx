import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Plus, Repeat } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { portalApi, type SupportedCurrency } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "GBP", "EUR", "GHS", "NGN", "KES", "UGX", "ZAR"];

type BillingInterval = "monthly" | "quarterly" | "annual";

const INTERVAL_DAYS: Record<BillingInterval, number> = {
  monthly: 30,
  quarterly: 90,
  annual: 365,
};

function defaultDueDate(interval: BillingInterval): string {
  const d = new Date(Date.now() + INTERVAL_DAYS[interval] * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export default function SubscriptionsPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const canWrite = session.scopes.includes("payments:write");

  const [showCreate, setShowCreate] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [planName, setPlanName] = useState("");
  const [currency, setCurrency] = useState<SupportedCurrency>("USD");
  const [amount, setAmount] = useState("99.00");
  const [taxPct, setTaxPct] = useState("0");
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const [issueImmediately, setIssueImmediately] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["invoice-summary"],
    queryFn: portalApi.getInvoiceSummary,
    retry: false,
  });

  const invoicesQuery = useQuery({
    queryKey: ["invoices"],
    queryFn: portalApi.getInvoices,
    retry: false,
  });

  const customersQuery = useQuery({
    queryKey: ["customers"],
    queryFn: portalApi.getCustomers,
    retry: false,
  });

  const createCycleMutation = useMutation({
    mutationFn: () => {
      if (!customerId) throw new Error("Select a customer for this billing cycle.");
      const unitMinor = Math.round(Number(amount) * 100);
      if (!Number.isFinite(unitMinor) || unitMinor <= 0) {
        throw new Error("Enter a valid positive plan amount.");
      }
      const taxRateBps = Math.max(0, Math.round((Number(taxPct) || 0) * 100));
      const label = planName.trim() || `${interval.charAt(0).toUpperCase()}${interval.slice(1)} Plan`;
      return portalApi.createInvoice({
        customerId,
        currency,
        dueDate: defaultDueDate(interval),
        taxRateBps,
        notes: `Recurring billing cycle (${interval}) — ${label}`,
        issueImmediately,
        enabledMethods: ["card", "mobile_money", "bank_transfer", "smartpay_wallet"],
        items: [{ description: `${label} (${interval} billing cycle)`, quantity: 1, unitPriceMinor: unitMinor }],
      });
    },
    onSuccess: async (res) => {
      setFeedback({
        kind: "success",
        text: `Generated billing cycle invoice ${res.invoiceNumber} (${res.status}).`,
      });
      setPlanName("");
      setShowCreate(false);
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
      await queryClient.invalidateQueries({ queryKey: ["invoice-summary"] });
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not create billing cycle invoice.",
      });
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    createCycleMutation.mutate();
  }

  const invoices = invoicesQuery.data ?? [];
  const summary = summaryQuery.data;

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Billing & Customers"
        title="Subscriptions & recurring billing"
        description="Generate monthly, quarterly, or annual billing cycle invoices linked directly to your customer directory and atomic ledger."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/invoices"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              All invoices
            </Link>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" />
                New billing cycle
              </button>
            )}
          </div>
        }
      />

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            feedback.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
              : "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.kind === "success" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Open cycles</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {summary?.openCount ?? "—"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Awaiting payment</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Overdue renewals</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-700 dark:text-rose-400">
            {summary?.overdueCount ?? "—"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Follow up or send reminder</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Paid cycles</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary?.paidCount ?? "—"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Settled to ledger</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Collection rate</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {summary ? `${summary.collectionRatePct.toFixed(1)}%` : "—"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Across {summary?.totalCount ?? 0} invoices</p>
        </div>
      </section>

      {showCreate && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                Create recurring billing cycle invoice
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generates a live Cloud SQL invoice with hosted checkout link and cycle metadata.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Customer
              <select
                required
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">Select customer…</option>
                {(customersQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Plan name
              <input
                type="text"
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="e.g. Growth Retainer"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Billing interval
              <select
                value={interval}
                onChange={(e) => setInterval(e.target.value as BillingInterval)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="monthly">Monthly (due in 30 days)</option>
                <option value="quarterly">Quarterly (due in 90 days)</option>
                <option value="annual">Annual (due in 365 days)</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Currency
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Cycle amount
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tax rate (%)
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                value={taxPct}
                onChange={(e) => setTaxPct(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={issueImmediately}
                onChange={(e) => setIssueImmediately(e.target.checked)}
                className="rounded border-slate-300"
              />
              Issue immediately with hosted payment link
            </label>
            <button
              type="submit"
              disabled={createCycleMutation.isPending}
              className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-55"
            >
              {createCycleMutation.isPending ? "Generating…" : "Generate cycle invoice"}
            </button>
          </div>
        </form>
      )}

      <p className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
        <strong className="text-slate-800 dark:text-slate-200">Automated renewal note:</strong>{" "}
        Cycle invoices are stored and paid live via hosted checkout today. Automated background
        card-on-file charging and dunning retries activate once a recurring billing token processor
        (such as Stripe Billing) is connected.
      </p>

      {/* Billing Cycle Table */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Repeat className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Active &amp; recent billing cycles
            </h2>
          </div>
          <Link
            to="/customers"
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
          >
            Customers <ArrowRight className="h-3 w-3" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Invoice</th>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 font-medium">Due date</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {invoicesQuery.isPending ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                    Loading billing cycles…
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                    No billing cycles yet. Generate your first cycle invoice above.
                  </td>
                </tr>
              ) : (
                invoices.slice(0, 20).map((inv) => (
                  <tr key={inv.id} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-4 py-2 text-slate-700 dark:text-slate-300">
                      {inv.customerName || "Customer"}
                    </td>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-4 py-2 capitalize font-medium text-slate-700 dark:text-slate-300">
                      {inv.status}
                    </td>
                    <td className="px-5 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatMinorUnits(inv.totalMinor)} {inv.currency}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
