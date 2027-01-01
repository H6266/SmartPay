import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, BarChart3, Eye, EyeOff, TrendingDown, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { portalApi } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";

export default function FinancialIntelligencePage() {
  const { balancesHidden, toggleBalancesHidden } = useWalletBalance();
  const [selectedCurrency, setSelectedCurrency] = useState<string>("ALL");

  const summaryQuery = useQuery({
    queryKey: ["merchant-summary"],
    queryFn: portalApi.getMerchantSummary,
  });

  const ledgerQuery = useQuery({
    queryKey: ["wallet-ledger", ""],
    queryFn: () => portalApi.getWalletLedger(),
  });

  const fxQuery = useQuery({
    queryKey: ["wallet-fx-history"],
    queryFn: portalApi.getWalletFxHistory,
  });

  const invoiceSummaryQuery = useQuery({
    queryKey: ["invoice-summary"],
    queryFn: portalApi.getInvoiceSummary,
    retry: false,
  });

  const txQuery = useQuery({
    queryKey: ["transactions", { limit: 100, page: 1 }],
    queryFn: () => portalApi.getTransactions({ limit: 100, page: 1 }),
  });

  const currencies = useMemo(() => {
    const set = new Set<string>();
    for (const row of summaryQuery.data ?? []) set.add(row.currency);
    for (const row of ledgerQuery.data ?? []) set.add(row.currency);
    return Array.from(set).sort();
  }, [summaryQuery.data, ledgerQuery.data]);

  // Real cash-flow aggregation from append-only wallet ledger
  const cashFlowByCurrency = useMemo(() => {
    const map = new Map<string, { inflow: number; outflow: number; count: number }>();
    for (const entry of ledgerQuery.data ?? []) {
      if (selectedCurrency !== "ALL" && entry.currency !== selectedCurrency) continue;
      const b = map.get(entry.currency) ?? { inflow: 0, outflow: 0, count: 0 };
      const amt = Number(entry.amountMinor);
      if (entry.direction === "credit") b.inflow += amt;
      else b.outflow += amt;
      b.count += 1;
      map.set(entry.currency, b);
    }
    return Array.from(map.entries()).map(([currency, v]) => ({
      currency,
      ...v,
      net: v.inflow - v.outflow,
    }));
  }, [ledgerQuery.data, selectedCurrency]);

  const activeHeadlineCurrency =
    selectedCurrency !== "ALL"
      ? selectedCurrency
      : cashFlowByCurrency[0]?.currency ?? summaryQuery.data?.[0]?.currency ?? "USD";

  const headlineFlow = cashFlowByCurrency.find((r) => r.currency === activeHeadlineCurrency) ?? {
    currency: activeHeadlineCurrency,
    inflow: 0,
    outflow: 0,
    net: 0,
    count: 0,
  };

  // Real payment method mix from latest 100 transactions
  const methodMix = useMemo(() => {
    const map = new Map<string, { count: number; volumeMinor: number }>();
    const rows = txQuery.data?.transactions ?? [];
    for (const tx of rows) {
      if (selectedCurrency !== "ALL" && tx.currency !== selectedCurrency) continue;
      const b = map.get(tx.paymentMethod) ?? { count: 0, volumeMinor: 0 };
      b.count += 1;
      b.volumeMinor += Number(tx.amountMinor);
      map.set(tx.paymentMethod, b);
    }
    const totalCount = Array.from(map.values()).reduce((sum, item) => sum + item.count, 0) || 1;
    return Array.from(map.entries())
      .map(([method, v]) => ({
        method,
        count: v.count,
        pct: Math.round((v.count / totalCount) * 100),
      }))
      .sort((a, b) => b.count - a.count);
  }, [txQuery.data, selectedCurrency]);

  // Real FX pair volume & spread fees
  const fxPairs = useMemo(() => {
    const map = new Map<string, { count: number; soldMinor: number; feeMinor: number; sourceCurrency: string }>();
    for (const fx of fxQuery.data ?? []) {
      const pair = `${fx.sourceCurrency} → ${fx.targetCurrency}`;
      const b = map.get(pair) ?? {
        count: 0,
        soldMinor: 0,
        feeMinor: 0,
        sourceCurrency: fx.sourceCurrency,
      };
      b.count += 1;
      b.soldMinor += Number(fx.sourceAmountMinor);
      b.feeMinor += Number(fx.feeMinor);
      map.set(pair, b);
    }
    return Array.from(map.entries()).map(([pair, v]) => ({ pair, ...v }));
  }, [fxQuery.data]);

  const maxFlowValue = Math.max(
    1,
    ...cashFlowByCurrency.flatMap((r) => [r.inflow, r.outflow])
  );

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Financial Intelligence"
        title="Cash-flow & revenue insights"
        description="Authoritative inflow, outflow, payment rail mix, FX spread, and invoice collection metrics computed live from your ledger."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter analytics by currency"
              value={selectedCurrency}
              onChange={(e) => setSelectedCurrency(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All currencies</option>
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleBalancesHidden}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {balancesHidden ? <Eye size={14} /> : <EyeOff size={14} />}
              {balancesHidden ? "Show" : "Hide"}
            </button>
            <Link
              to="/tax-receipts"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
            >
              Export statement
            </Link>
          </div>
        }
      />

      {/* 4-column KPI strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            Wallet inflows ({headlineFlow.currency})
          </p>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
            {maskAmount(formatMinorUnits(String(headlineFlow.inflow)), balancesHidden)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Credits posted in ledger
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <TrendingDown className="h-3.5 w-3.5 text-slate-500" />
            Wallet outflows ({headlineFlow.currency})
          </p>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-50">
            {maskAmount(formatMinorUnits(String(headlineFlow.outflow)), balancesHidden)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Payouts, swaps &amp; transfers
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Net cash flow ({headlineFlow.currency})
          </p>
          <p
            className={`mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums ${
              headlineFlow.net >= 0
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-rose-700 dark:text-rose-400"
            }`}
          >
            {headlineFlow.net >= 0 ? "+" : "-"}
            {maskAmount(formatMinorUnits(String(Math.abs(headlineFlow.net))), balancesHidden)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {headlineFlow.count} ledger postings
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Invoice collection rate
          </p>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-50">
            {invoiceSummaryQuery.data ? `${invoiceSummaryQuery.data.collectionRatePct.toFixed(1)}%` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {invoiceSummaryQuery.data
              ? `${invoiceSummaryQuery.data.paidCount} of ${invoiceSummaryQuery.data.totalCount} invoices paid`
              : "No invoice data yet"}
          </p>
        </div>
      </section>

      {/* Cash-flow bar chart + Rail mix */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                Inflows vs. outflows by currency
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Comparing real wallet ledger credits (emerald) against debits (slate).
              </p>
            </div>
            <BarChart3 className="h-4 w-4 text-slate-400" />
          </div>

          {cashFlowByCurrency.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No wallet ledger activity recorded yet. Recharge a wallet or complete a payout to see
              cash-flow bars.
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {cashFlowByCurrency.map((row) => {
                const inPct = Math.max(2, Math.round((row.inflow / maxFlowValue) * 100));
                const outPct = Math.max(row.outflow > 0 ? 2 : 0, Math.round((row.outflow / maxFlowValue) * 100));
                return (
                  <div key={row.currency} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {row.currency}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        In {maskAmount(formatMinorUnits(String(row.inflow)), balancesHidden)} · Out{" "}
                        {maskAmount(formatMinorUnits(String(row.outflow)), balancesHidden)}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-600 transition-all"
                          style={{ width: `${row.inflow > 0 ? inPct : 0}%` }}
                          aria-label={`${row.currency} inflows`}
                        />
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-slate-700 transition-all dark:bg-slate-400"
                          style={{ width: `${outPct}%` }}
                          aria-label={`${row.currency} outflows`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
            Payment method mix
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Distribution across your latest 100 recorded transactions.
          </p>

          {methodMix.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No transactions recorded yet for this filter.
            </div>
          ) : (
            <div className="mt-5 space-y-3.5">
              {methodMix.map((item) => (
                <div key={item.method} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium capitalize text-slate-800 dark:text-slate-200">
                      {item.method.replaceAll("_", " ")}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {item.count} ({item.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-slate-900 dark:bg-emerald-500"
                      style={{ width: `${item.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* FX Volume & Fees + Captured vs Refunded */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                FX conversion volume &amp; fees
              </h2>
            </div>
            <Link
              to="/international"
              className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Open FX desk →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Pair</th>
                  <th className="px-4 py-2.5 text-right font-medium">Swaps</th>
                  <th className="px-4 py-2.5 text-right font-medium">Volume</th>
                  <th className="px-5 py-2.5 text-right font-medium">Fees</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {fxPairs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      No FX swaps recorded yet.
                    </td>
                  </tr>
                ) : (
                  fxPairs.map((row) => (
                    <tr key={row.pair} className="h-10">
                      <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {row.pair}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {row.count}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {maskAmount(formatMinorUnits(String(row.soldMinor)), balancesHidden)}{" "}
                        {row.sourceCurrency}
                      </td>
                      <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-500">
                        {maskAmount(formatMinorUnits(String(row.feeMinor)), balancesHidden)}{" "}
                        {row.sourceCurrency}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Captured revenue vs. refunds
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Currency</th>
                  <th className="px-4 py-2.5 text-right font-medium">Gross Captured</th>
                  <th className="px-4 py-2.5 text-right font-medium">Refunded</th>
                  <th className="px-5 py-2.5 text-right font-medium">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(summaryQuery.data ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      No captured payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  (summaryQuery.data ?? [])
                    .filter((r) => selectedCurrency === "ALL" || r.currency === selectedCurrency)
                    .map((row) => (
                      <tr key={row.currency} className="h-10">
                        <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {row.currency}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {maskAmount(formatMinorUnits(row.capturedGrossMinor), balancesHidden)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                          {maskAmount(formatMinorUnits(row.refundedMinor), balancesHidden)}
                        </td>
                        <td className="px-5 py-2 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {maskAmount(formatMinorUnits(row.netCapturedMinor), balancesHidden)}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
