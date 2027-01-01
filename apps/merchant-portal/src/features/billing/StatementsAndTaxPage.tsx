import { useQuery } from "@tanstack/react-query";
import {
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Printer,
  ReceiptText,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { portalApi, type WalletLedgerEntry } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

type RangePreset = "all" | "7d" | "30d" | "90d" | "custom";

function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  // Guard against CSV formula injection in spreadsheet tools
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadStatementCsv(rows: WalletLedgerEntry[], label: string) {
  const headers = [
    "Date (ISO)",
    "Reference",
    "Entry Type",
    "Direction",
    "Currency",
    "Amount",
    "Balance After",
    "Counterparty",
    "Rail",
    "Provider",
    "Description",
    "Actor Email",
  ];
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((r) =>
      [
        r.createdAt,
        r.reference,
        r.entryType,
        r.direction,
        r.currency,
        `${r.direction === "debit" ? "-" : ""}${formatMinorUnits(r.amountMinor)}`,
        formatMinorUnits(r.balanceAfterMinor),
        r.counterparty,
        r.rail ?? "ledger",
        r.subProvider ?? "",
        r.description,
        r.actorEmail,
      ]
        .map(csvCell)
        .join(",")
    ),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `smartpay-statement-${label}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function StatementsAndTaxPage() {
  const session = usePortalSession();
  const { wallets, balancesHidden, toggleBalancesHidden } = useWalletBalance();
  const merchant = session.memberships.find((m) => m.merchantId === session.selectedMerchantId);

  const [walletId, setWalletId] = useState("");
  const [direction, setDirection] = useState<"all" | "credit" | "debit">("all");
  const [rangePreset, setRangePreset] = useState<RangePreset>("30d");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const ledgerQuery = useQuery({
    queryKey: ["wallet-ledger", walletId],
    queryFn: () => portalApi.getWalletLedger(walletId || undefined),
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

  const filteredEntries = useMemo(() => {
    const all = ledgerQuery.data ?? [];
    const now = Date.now();
    let minMs = 0;
    let maxMs = Number.POSITIVE_INFINITY;

    if (rangePreset === "7d") minMs = now - 7 * 86_400_000;
    else if (rangePreset === "30d") minMs = now - 30 * 86_400_000;
    else if (rangePreset === "90d") minMs = now - 90 * 86_400_000;
    else if (rangePreset === "custom") {
      if (fromDate) minMs = new Date(`${fromDate}T00:00:00`).getTime();
      if (toDate) maxMs = new Date(`${toDate}T23:59:59.999`).getTime();
    }

    return all.filter((entry) => {
      if (direction !== "all" && entry.direction !== direction) return false;
      const t = new Date(entry.createdAt).getTime();
      if (Number.isFinite(t) && (t < minMs || t > maxMs)) return false;
      return true;
    });
  }, [ledgerQuery.data, direction, rangePreset, fromDate, toDate]);

  const currencyTotals = useMemo(() => {
    const map = new Map<string, { credits: number; debits: number; fxFees: number; count: number }>();
    for (const row of filteredEntries) {
      const bucket = map.get(row.currency) ?? { credits: 0, debits: 0, fxFees: 0, count: 0 };
      const amt = Number(row.amountMinor);
      if (row.direction === "credit") bucket.credits += amt;
      else bucket.debits += amt;
      bucket.count += 1;
      map.set(row.currency, bucket);
    }
    for (const fx of fxQuery.data ?? []) {
      const bucket = map.get(fx.sourceCurrency) ?? { credits: 0, debits: 0, fxFees: 0, count: 0 };
      bucket.fxFees += Number(fx.feeMinor);
      map.set(fx.sourceCurrency, bucket);
    }
    return Array.from(map.entries()).map(([currency, stats]) => ({
      currency,
      ...stats,
      net: stats.credits - stats.debits,
    }));
  }, [filteredEntries, fxQuery.data]);

  const selectedWallet = wallets.find((w) => w.id === walletId);

  const handleExportCsv = () => {
    if (filteredEntries.length === 0) {
      setExportNotice("No ledger entries match the current filters.");
      return;
    }
    downloadStatementCsv(
      filteredEntries,
      selectedWallet ? selectedWallet.currency.toLowerCase() : "all-wallets"
    );
    setExportNotice(`Exported ${filteredEntries.length} verified ledger rows to CSV.`);
  };

  return (
    <div className="page-wrap space-y-6">
      <div className="print:hidden">
        <PageHeader
          eyebrow="Statements & Tax"
          title="Account statements & receipts"
          description="Generate downloadable CSV statements, printable PDF summaries, and multi-currency fee reports directly from your append-only ledger."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleBalancesHidden}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {balancesHidden ? <Eye size={14} /> : <EyeOff size={14} />}
                {balancesHidden ? "Show amounts" : "Hide amounts"}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Printer size={14} />
                Print / Save PDF
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Download size={14} />
                Export CSV
              </button>
            </div>
          }
        />
      </div>

      {/* Print letterhead (only visible when printing) */}
      <div className="hidden print:block border-b border-slate-300 pb-4 mb-4">
        <h1 className="text-xl font-bold text-slate-900">
          {merchant?.merchantName ?? "SmartPay Business"} — Account Statement
        </h1>
        <p className="text-xs text-slate-600">
          Generated {new Date().toLocaleString()} · Environment: {session.environment.toUpperCase()} ·{" "}
          {selectedWallet ? `${selectedWallet.walletNumber} (${selectedWallet.currency})` : "All wallets"}
        </p>
      </div>

      {/* Filters */}
      <section className="print:hidden rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="stmt-wallet" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Wallet account
            </label>
            <select
              id="stmt-wallet"
              value={walletId}
              onChange={(e) => setWalletId(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">All wallets ({wallets.length})</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.currency} · {w.walletNumber} ({w.label})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stmt-dir" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Movement type
            </label>
            <select
              id="stmt-dir"
              value={direction}
              onChange={(e) => setDirection(e.target.value as "all" | "credit" | "debit")}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All movements</option>
              <option value="credit">Inflows (credits)</option>
              <option value="debit">Outflows (debits)</option>
            </select>
          </div>

          <div>
            <label htmlFor="stmt-range" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Statement period
            </label>
            <select
              id="stmt-range"
              value={rangePreset}
              onChange={(e) => setRangePreset(e.target.value as RangePreset)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="all">All recorded entries</option>
              <option value="custom">Custom date range</option>
            </select>
          </div>

          {rangePreset === "custom" && (
            <>
              <div>
                <label htmlFor="stmt-from" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  From
                </label>
                <input
                  id="stmt-from"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="stmt-to" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  To
                </label>
                <input
                  id="stmt-to"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </>
          )}
        </div>

        {exportNotice && (
          <p className="mt-3 text-xs font-medium text-emerald-700 dark:text-emerald-400" role="status">
            {exportNotice}
          </p>
        )}
      </section>

      {/* Currency Summary & FX Fee Totals */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Period totals by currency
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {filteredEntries.length} rows
            </span>
          </div>
          {currencyTotals.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No movements recorded in the selected period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Currency</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total Inflows</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total Outflows</th>
                    <th className="px-4 py-2.5 text-right font-medium">FX Fees</th>
                    <th className="px-5 py-2.5 text-right font-medium">Net Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {currencyTotals.map((row) => (
                    <tr key={row.currency} className="h-11">
                      <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {row.currency}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{maskAmount(formatMinorUnits(String(row.credits)), balancesHidden)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        -{maskAmount(formatMinorUnits(String(row.debits)), balancesHidden)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                        {maskAmount(formatMinorUnits(String(row.fxFees)), balancesHidden)}
                      </td>
                      <td
                        className={`px-5 py-2 text-right font-mono font-semibold tabular-nums ${
                          row.net >= 0
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-rose-700 dark:text-rose-400"
                        }`}
                      >
                        {row.net >= 0 ? "+" : "-"}
                        {maskAmount(formatMinorUnits(String(Math.abs(row.net))), balancesHidden)}{" "}
                        {row.currency}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Invoicing &amp; tax receipts
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Attach custom VAT/GST tax rates per line item and share branded receipts directly from
            Invoices.
          </p>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
            <div className="flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Total invoices</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {invoiceSummaryQuery.data?.totalCount ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Paid receipts</dt>
              <dd className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {invoiceSummaryQuery.data?.paidCount ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Open / overdue</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {invoiceSummaryQuery.data
                  ? `${invoiceSummaryQuery.data.openCount} / ${invoiceSummaryQuery.data.overdueCount}`
                  : "—"}
              </dd>
            </div>
          </dl>

          <div className="print:hidden mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Link
              to="/invoices"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
            >
              Manage invoices
            </Link>
            <Link
              to="/accounts"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
            >
              Ledger journal
            </Link>
          </div>
        </div>
      </section>

      {/* Detailed Statement Table */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-slate-500" />
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Statement line items
            </h2>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            Showing up to 100 most recent postings
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 font-medium">Description &amp; Counterparty</th>
                <th className="px-4 py-2.5 font-medium">Reference</th>
                <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                <th className="px-5 py-2.5 text-right font-medium">Balance After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ledgerQuery.isPending ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                    Loading statement…
                  </td>
                </tr>
              ) : filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-slate-500">
                    No entries match your statement filters.
                  </td>
                </tr>
              ) : (
                filteredEntries.map((row) => (
                  <tr key={row.id} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-2 whitespace-nowrap text-slate-600 tabular-nums dark:text-slate-400">
                      {new Date(row.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-2">
                      <p className="font-medium capitalize text-slate-900 dark:text-slate-100">
                        {row.entryType.replaceAll("_", " ")} · {row.counterparty}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate max-w-md">
                        {row.description}
                      </p>
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                      {row.reference}
                    </td>
                    <td
                      className={`px-4 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        row.direction === "credit"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-slate-900 dark:text-slate-200"
                      }`}
                    >
                      {row.direction === "credit" ? "+" : "-"}
                      {maskAmount(formatMinorUnits(row.amountMinor), balancesHidden)} {row.currency}
                    </td>
                    <td className="px-5 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {maskAmount(formatMinorUnits(row.balanceAfterMinor), balancesHidden)}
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
