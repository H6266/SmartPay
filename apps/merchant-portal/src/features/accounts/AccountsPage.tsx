import { useQuery } from "@tanstack/react-query";
import { BookOpenCheck, Landmark, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { portalApi } from "../../api";
import { formatMinorUnits } from "../../format";
import { PageHeader } from "../../components/ui/PageHeader";

export default function AccountsPage() {
  const ledgerQuery = useQuery({
    queryKey: ["ledger"],
    queryFn: portalApi.getLedger,
  });

  const balances = ledgerQuery.data?.balances ?? [];
  const entries = ledgerQuery.data?.entries ?? [];

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="ACCOUNTS & LEDGER"
        title="Business accounts"
        description="Authoritative Cloud SQL merchant balances and append-only double-entry ledger postings."
      />

      <div className="notice notice-info accounts-balance-notice" role="status">
        <div className="notice-icon"><ShieldCheck size={17} /></div>
        <div>
          <strong>Internal ledger vs. external bank payouts</strong>
          <p>Balances below reflect atomic double-entry postings committed inside SmartPay. Settlement batch status indicates scheduled internal clearing and is not a confirmed external bank payout unless live rails are configured.</p>
        </div>
      </div>

      {ledgerQuery.isPending && <div className="table-state" role="status">Loading balances and ledger…</div>}
      {ledgerQuery.isError && <div className="table-state table-error" role="alert">{ledgerQuery.error.message}</div>}

      {ledgerQuery.data && balances.length === 0 && (
        <section className="accounts-empty">
          <span className="empty-icon"><Landmark size={20} /></span>
          <strong>No currency balances yet</strong>
          <p>Record a payment or complete a hosted checkout to post your first balanced ledger entry.</p>
          <Link to="/accept-payments" className="button button-primary mt-2">Accept a payment</Link>
        </section>
      )}

      {balances.length > 0 && (
        <section className="accounts-currency-grid" aria-label="Currency balances">
          {balances.map((b) => (
            <article className="accounts-currency-card" key={b.currency}>
              <header>
                <div className="accounts-currency-mark" aria-hidden="true">{b.currency.slice(0, 2)}</div>
                <div><h2>{b.currency}</h2><p>Atomic ledger balance · minor units</p></div>
              </header>
              <dl>
                <div><dt>Available</dt><dd className="tabular-nums">{formatMinorUnits(b.availableMinor)} <small>{b.currency}</small></dd></div>
                <div><dt>Pending</dt><dd className="tabular-nums">{formatMinorUnits(b.pendingMinor)} <small>{b.currency}</small></dd></div>
                <div><dt>Refunded</dt><dd className="tabular-nums">{formatMinorUnits(b.refundedMinor)} <small>{b.currency}</small></dd></div>
              </dl>
              <div className="accounts-currency-actions">
                <Link to="/transactions" className="text-link">View transactions <span>→</span></Link>
                <Link to="/settlements" className="text-link">View settlements <span>→</span></Link>
              </div>
            </article>
          ))}
        </section>
      )}

      <section className="mt-5 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookOpenCheck size={16} className="text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Double-entry ledger journal</h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{entries.length} postings</span>
        </div>
        {entries.length === 0 ? (
          <div className="table-state">No ledger entries recorded yet.</div>
        ) : (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Debit</th>
                  <th>Credit</th>
                  <th>Reference</th>
                  <th>Posted</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <strong className="font-mono text-xs">{e.account}</strong>
                      {e.transactionId && <small className="font-mono">{e.transactionId}</small>}
                    </td>
                    <td className="tabular-nums">{e.debitMinor !== "0" ? `${formatMinorUnits(e.debitMinor)} ${e.currency}` : "—"}</td>
                    <td className="tabular-nums">{e.creditMinor !== "0" ? `${formatMinorUnits(e.creditMinor)} ${e.currency}` : "—"}</td>
                    <td className="font-mono text-xs">{e.reference ?? e.postingReference ?? "—"}</td>
                    <td className="tabular-nums text-xs">{new Date(e.createdAt).toLocaleString()}</td>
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
