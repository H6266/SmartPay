import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Plus, ReceiptText, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  portalApi,
  type InvoiceRecord,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];
const ALL_METHODS: SupportedPaymentMethod[] = [
  "card",
  "mobile_money",
  "bank_transfer",
  "digital_wallet",
  "ussd",
  "qr",
  "tap",
  "smartpay_wallet",
];

interface DraftLine {
  description: string;
  quantity: string;
  unitPriceMinor: string;
}

export default function InvoicesPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"all" | InvoiceRecord["status"]>("all");
  const [customerId, setCustomerId] = useState("");
  const [currency, setCurrency] = useState<SupportedCurrency | "">("");
  const [dueDate, setDueDate] = useState("");
  const [taxPercent, setTaxPercent] = useState("0");
  const [notes, setNotes] = useState("");
  const [issueImmediately, setIssueImmediately] = useState(true);
  const [enabledMethods, setEnabledMethods] = useState<SupportedPaymentMethod[]>(["card", "mobile_money", "bank_transfer"]);
  const [items, setItems] = useState<DraftLine[]>([{ description: "", quantity: "1", unitPriceMinor: "" }]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const customersQuery = useQuery({ queryKey: ["customers"], queryFn: portalApi.getCustomers });
  const invoicesQuery = useQuery({ queryKey: ["invoices"], queryFn: portalApi.getInvoices });

  const createMutation = useMutation({
    mutationFn: portalApi.createInvoice,
    onSuccess: (created) => {
      setFeedback({
        kind: "success",
        text: `Invoice ${created.invoiceNumber} created (${created.status})${created.checkoutSessionId ? ` with checkout link /checkout/${created.checkoutSessionId}` : ""}.`,
      });
      setItems([{ description: "", quantity: "1", unitPriceMinor: "" }]);
      setNotes("");
      setDueDate("");
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to create invoice." }),
  });

  const issueMutation = useMutation({
    mutationFn: portalApi.issueInvoice,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["invoices"] }),
  });

  const voidMutation = useMutation({
    mutationFn: portalApi.voidInvoice,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["invoices"] }),
  });

  const subtotalMinor = items.reduce((sum, item) => {
    const qty = Number(item.quantity);
    const price = Number(item.unitPriceMinor);
    if (!Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price <= 0) return sum;
    return sum + Math.round(qty) * Math.round(price);
  }, 0);
  const taxRateBps = Math.max(0, Math.min(5000, Math.round((Number(taxPercent) || 0) * 100)));
  const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10_000);
  const totalMinor = subtotalMinor + taxMinor;

  const canWrite = session.scopes.includes("payments:write");
  const filtered = (invoicesQuery.data ?? []).filter((inv) => filter === "all" || inv.status === filter);

  function updateItem(idx: number, patch: Partial<DraftLine>) {
    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!customerId || !currency || !dueDate || enabledMethods.length === 0) {
      setFeedback({ kind: "error", text: "Choose a customer, currency, due date, and at least one payment rail." });
      return;
    }
    const parsedItems = items.map((row) => ({
      description: row.description.trim(),
      quantity: Number(row.quantity),
      unitPriceMinor: Number(row.unitPriceMinor),
    }));
    if (
      parsedItems.length === 0 ||
      parsedItems.some((i) => !i.description || !Number.isInteger(i.quantity) || i.quantity < 1 || !Number.isSafeInteger(i.unitPriceMinor) || i.unitPriceMinor <= 0)
    ) {
      setFeedback({ kind: "error", text: "Every line item needs a description, positive quantity, and positive minor-unit price." });
      return;
    }
    createMutation.mutate({
      customerId,
      currency,
      dueDate,
      taxRateBps,
      notes: notes.trim() || undefined,
      issueImmediately,
      enabledMethods,
      items: parsedItems,
    });
  }

  function copyCheckout(id: string, sessionId: string) {
    void navigator.clipboard.writeText(`${window.location.origin}/checkout/${sessionId}`);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="BILLING"
        title="Invoices and billing"
        description="Build itemized invoices with server-computed tax totals and automatic hosted checkout links that flip to Paid when settled."
      />

      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300"
              : "border-[#c7e2d3] bg-emerald-50 dark:bg-emerald-950/40 text-[#14533c]"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {canWrite && (
        <form onSubmit={handleSubmit} className="mb-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">Create itemized invoice</h2>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Customer *
              <select className="text-input" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">Select customer</option>
                {(customersQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.email})</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Currency *
              <select className="text-input" value={currency} onChange={(e) => setCurrency(e.target.value as SupportedCurrency)} required>
                <option value="">Select currency</option>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Due date *
              <input className="text-input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Tax rate (%)
              <input className="text-input tabular-nums" type="number" min={0} max={50} step="0.01" value={taxPercent} onChange={(e) => setTaxPercent(e.target.value)} />
            </label>
          </div>

          <div className="mt-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Line items *</span>
              <button
                type="button"
                className="text-action"
                onClick={() => setItems((prev) => [...prev, { description: "", quantity: "1", unitPriceMinor: "" }])}
              >
                <Plus size={13} /> Add line
              </button>
            </div>
            {items.map((row, idx) => (
              <div key={idx} className="grid gap-2 md:grid-cols-[1fr_100px_180px_auto]">
                <input
                  className="text-input"
                  value={row.description}
                  onChange={(e) => updateItem(idx, { description: e.target.value })}
                  placeholder="Service or product description"
                  required
                />
                <input
                  className="text-input tabular-nums"
                  type="number"
                  min={1}
                  value={row.quantity}
                  onChange={(e) => updateItem(idx, { quantity: e.target.value })}
                  placeholder="Qty"
                  required
                />
                <input
                  className="text-input tabular-nums"
                  type="number"
                  min={1}
                  step={1}
                  value={row.unitPriceMinor}
                  onChange={(e) => updateItem(idx, { unitPriceMinor: e.target.value })}
                  placeholder="Unit price (minor)"
                  required
                />
                {items.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove line item"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-md border border-slate-200 dark:border-slate-800 px-2.5 text-red-700 dark:text-red-300 hover:bg-red-50 dark:bg-red-950/40"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Invoice notes
              <input className="text-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms or PO reference" />
            </label>
            <div className="flex flex-col justify-end rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 text-xs tabular-nums">
              <div className="flex justify-between text-[#5c7066]"><span>Subtotal</span><span>{formatMinorUnits(String(subtotalMinor))} {currency}</span></div>
              <div className="flex justify-between text-[#5c7066]"><span>Tax ({taxPercent || 0}%)</span><span>{formatMinorUnits(String(taxMinor))} {currency}</span></div>
              <div className="mt-1 flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                <span>Total</span><span>{formatMinorUnits(String(totalMinor))} {currency}</span>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {ALL_METHODS.map((m) => (
              <label key={m} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={enabledMethods.includes(m)}
                  onChange={() =>
                    setEnabledMethods((prev) =>
                      prev.includes(m) ? prev.filter((item) => item !== m) : [...prev, m]
                    )
                  }
                  className="accent-[#176b4d]"
                />
                {m.replaceAll("_", " ")}
              </label>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
            <label className="flex items-center gap-2 text-xs text-[#4f6259]">
              <input type="checkbox" checked={issueImmediately} onChange={(e) => setIssueImmediately(e.target.checked)} className="accent-[#176b4d]" />
              Issue immediately and generate hosted checkout link
            </label>
            <button type="submit" disabled={createMutation.isPending} className="button button-primary">
              <ReceiptText size={15} /> {createMutation.isPending ? "Creating…" : "Create invoice"}
            </button>
          </div>
        </form>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
            {(["all", "draft", "open", "paid", "void"] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setFilter(status)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                  filter === status ? "bg-emerald-600 dark:bg-emerald-600 text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {status}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{filtered.length} invoices</span>
        </div>

        {invoicesQuery.isPending && <div className="table-state">Loading invoices…</div>}
        {invoicesQuery.isError && <div className="table-state table-error">{invoicesQuery.error.message}</div>}
        {invoicesQuery.data && filtered.length === 0 && (
          <div className="table-state">No invoices in this status yet.</div>
        )}
        {filtered.length > 0 && (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Due</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <strong className="font-mono">{inv.invoiceNumber}</strong>
                      <small>{inv.items.length} line item{inv.items.length === 1 ? "" : "s"}</small>
                    </td>
                    <td>
                      <strong>{inv.customerName}</strong>
                      <small>{inv.customerEmail}</small>
                    </td>
                    <td className="tabular-nums">{inv.dueDate}</td>
                    <td className="tabular-nums font-semibold">{formatMinorUnits(inv.totalMinor)} {inv.currency}</td>
                    <td><StatusBadge status={inv.status as "pending"} /></td>
                    <td className="whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        {inv.checkoutSessionId && (
                          <>
                            <button type="button" onClick={() => copyCheckout(inv.id, inv.checkoutSessionId!)} className="text-action">
                              {copiedId === inv.id ? <Check size={13} /> : <Copy size={13} />}
                              {copiedId === inv.id ? "Copied" : "Link"}
                            </button>
                            <a href={`/checkout/${inv.checkoutSessionId}`} target="_blank" rel="noreferrer" className="text-action">
                              <ExternalLink size={13} /> Pay
                            </a>
                          </>
                        )}
                        {canWrite && inv.status === "draft" && (
                          <button type="button" onClick={() => issueMutation.mutate(inv.id)} className="text-action">
                            Issue
                          </button>
                        )}
                        {canWrite && (inv.status === "draft" || inv.status === "open") && (
                          <button type="button" onClick={() => voidMutation.mutate(inv.id)} className="text-action text-danger">
                            Void
                          </button>
                        )}
                      </div>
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
