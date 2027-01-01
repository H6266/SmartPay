import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Route, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { portalApi } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";

type CapabilityFilter = "all" | "checkout" | "recharge" | "payout";

export default function PaymentRoutingPage() {
  const [filter, setFilter] = useState<CapabilityFilter>("all");
  const [search, setSearch] = useState("");

  const railsQuery = useQuery({
    queryKey: ["payment-rails"],
    queryFn: portalApi.getRails,
    staleTime: 120_000,
  });

  const rails = railsQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rails
      .filter((r) => {
        if (filter === "checkout") return r.supportsCheckout;
        if (filter === "recharge") return r.supportsRecharge;
        if (filter === "payout") return r.supportsPayout;
        return true;
      })
      .map((r) => {
        if (!q) return r;
        const railMatch =
          r.label.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
        const matchingSubs = r.subProviders.filter(
          (sp) =>
            sp.label.toLowerCase().includes(q) || sp.region.toLowerCase().includes(q)
        );
        if (railMatch) return r;
        return { ...r, subProviders: matchingSubs };
      })
      .filter((r) => r.subProviders.length > 0);
  }, [rails, filter, search]);

  const liveCount = rails.filter((r) => r.mode === "live").length;
  const subProviderCount = rails.reduce((sum, r) => sum + r.subProviders.length, 0);

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Payments & Rails"
        title="Payment methods & routing"
        description="Live availability across Cards, Mobile Money, Bank Transfers (ACH, SEPA, SWIFT), Digital Wallets, USSD, QR, Tap, and SmartPay Wallet."
        actions={
          <div className="flex items-center gap-2">
            <Link
              to="/accept-payments"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
            >
              Accept payments
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        }
      />

      {/* Summary strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Payment families</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {rails.length || "—"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {subProviderCount} networks &amp; corridors
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Live rails active</p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {liveCount} / {rails.length || 0}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Detected from server credentials
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Default failover</p>
          <p className="mt-1 font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
            Deterministic rail routing
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            SmartPay Wallet settles atomically in real time
          </p>
        </div>
      </section>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
          {(
            [
              { id: "all", label: "All rails" },
              { id: "checkout", label: "Checkout" },
              { id: "recharge", label: "Wallet recharge" },
              { id: "payout", label: "Payouts" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`h-8 rounded-md px-3 text-xs font-medium transition ${
                filter === item.id
                  ? "bg-slate-900 text-white dark:bg-emerald-600"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search MoMo, SEPA, ACH, GH…"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Rail cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {railsQuery.isPending ? (
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Loading live rail catalog…
          </div>
        ) : filtered.length === 0 ? (
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            No payment methods match your current search or capability filter.
          </div>
        ) : (
          filtered.map((rail) => (
            <article
              key={rail.id}
              className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <Route className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rail.label}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {rail.description}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${
                    rail.mode === "live"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {rail.mode === "live" && <CheckCircle2 className="h-3.5 w-3.5" />}
                  {rail.mode === "live" ? "Live" : "Sandbox"}
                </span>
              </div>

              <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                {rail.subProviders.map((sp) => (
                  <div key={sp.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 dark:text-slate-200">{sp.label}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {sp.region} · {sp.settlementHint}
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                      {(sp.feeBps / 100).toFixed(2)}%
                    </span>
                  </div>
                ))}
              </div>

              <p className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Supports:{" "}
                {[
                  rail.supportsCheckout ? "Checkout" : null,
                  rail.supportsRecharge ? "Recharge" : null,
                  rail.supportsPayout ? "Payouts" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
