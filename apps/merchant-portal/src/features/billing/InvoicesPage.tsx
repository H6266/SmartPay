import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  Eye,
  Mail,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Send,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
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

const TAX_PRESETS = [
  { label: "0%", value: "0" },
  { label: "5%", value: "5" },
  { label: "7.5%", value: "7.5" },
  { label: "12.5%", value: "12.5" },
  { label: "15%", value: "15" },
  { label: "20%", value: "20" },
];

const DUE_PRESETS = [
  { label: "Due on receipt", days: 0 },
  { label: "Net 7", days: 7 },
  { label: "Net 14", days: 14 },
  { label: "Net 30", days: 30 },
];

interface DraftLine {
  description: string;
  quantity: string;
  unitPriceMajor: string;
}

type StatusFilter = "all" | "draft" | "open" | "overdue" | "paid" | "void";

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function majorToMinor(raw: string): number {
  const cleaned = raw.trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function minorToMajorInput(minor: string): string {
  const num = Number(minor);
  if (!Number.isFinite(num)) return "";
  return (num / 100).toFixed(2);
}

/** Escape CSV cells and neutralize spreadsheet formula prefixes (=, +, -, @, \t, \r). */
function safeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export default function InvoicesPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const canWrite = session.scopes.includes("payments:write");
  const activeMerchant = session.memberships.find(
    (m) => m.merchantId === session.selectedMerchantId
  );
  const merchantName = activeMerchant?.merchantName ?? "SmartPay Merchant";

  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNumber, setEditingNumber] = useState<string | null>(null);

  const [customerId, setCustomerId] = useState("");
  const [currency, setCurrency] = useState<SupportedCurrency>("USD");
  const [dueDate, setDueDate] = useState(() => addDaysIso(14));
  const [taxPercent, setTaxPercent] = useState("0");
  const [notes, setNotes] = useState("");
  const [issueImmediately, setIssueImmediately] = useState(true);
  const [enabledMethods, setEnabledMethods] = useState<SupportedPaymentMethod[]>([
    "card",
    "mobile_money",
    "bank_transfer",
    "smartpay_wallet",
  ]);
  const [items, setItems] = useState<DraftLine[]>([
    { description: "", quantity: "1", unitPriceMajor: "" },
  ]);

  // Quick-create customer inline drawer
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustEmail, setNewCustEmail] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newCustCountry, setNewCustCountry] = useState("GH");

  // Modals & UI feedback
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [markPaidTarget, setMarkPaidTarget] = useState<InvoiceRecord | null>(null);
  const [markPaidRef, setMarkPaidRef] = useState("");
  const [markPaidNote, setMarkPaidNote] = useState("");
  const [reminderDraft, setReminderDraft] = useState<{
    invoiceNumber: string;
    recipientEmail: string;
    subject: string;
    body: string;
    checkoutUrl: string | null;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null
  );

  const customersQuery = useQuery({ queryKey: ["customers"], queryFn: portalApi.getCustomers });
  const invoicesQuery = useQuery({ queryKey: ["invoices"], queryFn: portalApi.getInvoices });
  const summaryQuery = useQuery({
    queryKey: ["invoices-summary"],
    queryFn: portalApi.getInvoiceSummary,
  });

  const refreshInvoices = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["invoices"] }),
      queryClient.invalidateQueries({ queryKey: ["invoices-summary"] }),
    ]);

  const resetBuilder = () => {
    setEditingId(null);
    setEditingNumber(null);
    setItems([{ description: "", quantity: "1", unitPriceMajor: "" }]);
    setNotes("");
    setTaxPercent("0");
    setDueDate(addDaysIso(14));
  };

  const createCustomerMutation = useMutation({
    mutationFn: portalApi.createCustomer,
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      setCustomerId(created.id);
      setShowNewCustomer(false);
      setNewCustName("");
      setNewCustEmail("");
      setNewCustPhone("");
      setFeedback({
        kind: "success",
        text: `Customer "${created.name}" added and selected.`,
      });
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not create customer.",
      }),
  });

  const createMutation = useMutation({
    mutationFn: portalApi.createInvoice,
    onSuccess: async (created) => {
      setFeedback({
        kind: "success",
        text: `Invoice ${created.invoiceNumber} created (${created.status})${
          created.checkoutSessionId
            ? ` with hosted pay link /checkout/${created.checkoutSessionId}`
            : ""
        }.`,
      });
      resetBuilder();
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to create invoice.",
      }),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: Parameters<typeof portalApi.updateInvoice>[1];
    }) => portalApi.updateInvoice(id, body),
    onSuccess: async () => {
      setFeedback({
        kind: "success",
        text: `Draft invoice ${editingNumber ?? ""} updated.`,
      });
      resetBuilder();
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to update draft invoice.",
      }),
  });

  const issueMutation = useMutation({
    mutationFn: portalApi.issueInvoice,
    onSuccess: async (res) => {
      setFeedback({
        kind: "success",
        text: `Invoice issued with checkout link /checkout/${res.checkoutSessionId}.`,
      });
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not issue invoice.",
      }),
  });

  const duplicateMutation = useMutation({
    mutationFn: portalApi.duplicateInvoice,
    onSuccess: async (res) => {
      setFeedback({
        kind: "success",
        text: `Duplicated to fresh draft ${res.invoiceNumber}.`,
      });
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not duplicate invoice.",
      }),
  });

  const markPaidMutation = useMutation({
    mutationFn: ({ id, reference, note }: { id: string; reference?: string; note?: string }) =>
      portalApi.markInvoicePaid(id, { reference, note }),
    onSuccess: async () => {
      setMarkPaidTarget(null);
      setMarkPaidRef("");
      setMarkPaidNote("");
      setFeedback({ kind: "success", text: "Invoice marked as paid and checkout link closed." });
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not mark invoice as paid.",
      }),
  });

  const remindMutation = useMutation({
    mutationFn: portalApi.remindInvoice,
    onSuccess: (draft) => {
      setReminderDraft(draft);
      setFeedback({
        kind: "success",
        text: `Payment reminder drafted and logged for ${draft.recipientEmail}.`,
      });
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not prepare reminder.",
      }),
  });

  const voidMutation = useMutation({
    mutationFn: portalApi.voidInvoice,
    onSuccess: async () => {
      setFeedback({ kind: "success", text: "Invoice voided and checkout link expired." });
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not void invoice.",
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: portalApi.deleteInvoice,
    onSuccess: async () => {
      setConfirmDeleteId(null);
      setFeedback({ kind: "success", text: "Draft invoice deleted." });
      await refreshInvoices();
    },
    onError: (err) =>
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not delete draft invoice.",
      }),
  });

  const subtotalMinor = items.reduce((sum, item) => {
    const qty = Number(item.quantity);
    const priceMinor = majorToMinor(item.unitPriceMajor);
    if (!Number.isFinite(qty) || qty <= 0 || priceMinor <= 0) return sum;
    return sum + Math.round(qty) * priceMinor;
  }, 0);
  const taxRateBps = Math.max(0, Math.min(5000, Math.round((Number(taxPercent) || 0) * 100)));
  const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10_000);
  const totalMinor = subtotalMinor + taxMinor;

  const filtered = useMemo(() => {
    const list = invoicesQuery.data ?? [];
    const term = search.trim().toLowerCase();
    return list.filter((inv) => {
      const matchesStatus =
        filter === "all"
          ? true
          : filter === "overdue"
            ? inv.isOverdue
            : inv.status === filter;
      if (!matchesStatus) return false;
      if (!term) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(term) ||
        inv.customerName.toLowerCase().includes(term) ||
        inv.customerEmail.toLowerCase().includes(term) ||
        inv.currency.toLowerCase().includes(term) ||
        (inv.notes ?? "").toLowerCase().includes(term)
      );
    });
  }, [invoicesQuery.data, filter, search]);

  function updateItem(idx: number, patch: Partial<DraftLine>) {
    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function startEditingDraft(inv: InvoiceRecord) {
    setEditingId(inv.id);
    setEditingNumber(inv.invoiceNumber);
    setCustomerId(inv.customerId);
    setCurrency(inv.currency as SupportedCurrency);
    setDueDate(inv.dueDate);
    setTaxPercent((inv.taxRateBps / 100).toString());
    setNotes(inv.notes ?? "");
    setItems(
      inv.items.length > 0
        ? inv.items.map((i) => ({
            description: i.description,
            quantity: String(i.quantity),
            unitPriceMajor: minorToMajorInput(i.unitPriceMinor),
          }))
        : [{ description: "", quantity: "1", unitPriceMajor: "" }]
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!customerId || !dueDate || (!editingId && enabledMethods.length === 0)) {
      setFeedback({
        kind: "error",
        text: "Choose a customer, due date, and at least one payment rail.",
      });
      return;
    }
    const parsedItems = items.map((row) => ({
      description: row.description.trim(),
      quantity: Number(row.quantity),
      unitPriceMinor: majorToMinor(row.unitPriceMajor),
    }));
    if (
      parsedItems.length === 0 ||
      parsedItems.some(
        (i) =>
          !i.description ||
          !Number.isInteger(i.quantity) ||
          i.quantity < 1 ||
          !Number.isSafeInteger(i.unitPriceMinor) ||
          i.unitPriceMinor <= 0
      )
    ) {
      setFeedback({
        kind: "error",
        text: "Every line item needs a description, positive integer quantity, and positive price (e.g. 49.50).",
      });
      return;
    }

    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        body: {
          customerId,
          currency,
          dueDate,
          taxRateBps,
          notes: notes.trim() || null,
          items: parsedItems,
        },
      });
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

  function handleCreateCustomer(e: FormEvent) {
    e.preventDefault();
    if (!newCustName.trim() || !newCustEmail.trim()) return;
    createCustomerMutation.mutate({
      name: newCustName.trim(),
      email: newCustEmail.trim(),
      phone: newCustPhone.trim() || undefined,
      country: newCustCountry.trim().toUpperCase() || "GH",
    });
  }

  async function copyText(tag: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      window.setTimeout(() => setCopiedId((prev) => (prev === tag ? null : prev)), 2000);
    } catch {
      setFeedback({ kind: "error", text: "Clipboard access was blocked by the browser." });
    }
  }

  function exportCsv() {
    const headers = [
      "Invoice Number",
      "Customer",
      "Email",
      "Currency",
      "Due Date",
      "Subtotal",
      "Tax",
      "Total",
      "Status",
      "Overdue",
      "Paid At",
      "Checkout Link",
      "Notes",
    ];
    const rows = filtered.map((inv) => [
      inv.invoiceNumber,
      inv.customerName,
      inv.customerEmail,
      inv.currency,
      inv.dueDate,
      (Number(inv.subtotalMinor) / 100).toFixed(2),
      (Number(inv.taxMinor) / 100).toFixed(2),
      (Number(inv.totalMinor) / 100).toFixed(2),
      inv.status,
      inv.isOverdue ? "Yes" : "No",
      inv.paidAt ?? "",
      inv.checkoutSessionId ? `${window.location.origin}/checkout/${inv.checkoutSessionId}` : "",
      inv.notes ?? "",
    ]);
    const csv = [headers, ...rows].map((row) => row.map(safeCsvCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `smartpay-invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const summary = summaryQuery.data;

  return (
    <div className="page-wrap">
      <div className="print:hidden">
        <PageHeader
          eyebrow="BILLING & RECEIVABLES"
          title="Invoices and billing"
          description="Create itemized invoices with automatic hosted checkout links, aging insights, print/PDF receipts, payment reminders, and REST API automation."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/developers" className="button button-secondary">
                <ReceiptText size={14} /> Automate via API
              </Link>
              <button
                type="button"
                onClick={exportCsv}
                disabled={filtered.length === 0}
                className="button button-secondary"
              >
                <Download size={14} /> Export CSV
              </button>
            </div>
          }
        />

        {/* KPI & Aging Summary Strip */}
        <section className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Draft
            </span>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {summary?.draftCount ?? "—"}
            </div>
            <small className="text-[11px] text-slate-500 dark:text-slate-400">Ready to edit</small>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-cyan-700 dark:text-cyan-400">
              Open
            </span>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {summary?.openCount ?? "—"}
            </div>
            <small className="text-[11px] text-slate-500 dark:text-slate-400">
              Awaiting payment
            </small>
          </div>
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              Overdue
            </span>
            <div className="mt-1 text-2xl font-bold tabular-nums text-amber-900 dark:text-amber-300">
              {summary?.overdueCount ?? "—"}
            </div>
            <small className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
              Past due date
            </small>
          </div>
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
              Paid
            </span>
            <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-900 dark:text-emerald-300">
              {summary?.paidCount ?? "—"}
            </div>
            <small className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
              Settled / collected
            </small>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Collection rate
            </span>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {summary ? `${summary.collectionRatePct}%` : "—"}
            </div>
            <small className="text-[11px] text-slate-500 dark:text-slate-400">
              Paid / (open + paid)
            </small>
          </div>
        </section>

        {summary && summary.byCurrency.length > 0 && (
          <div className="mb-5 flex flex-wrap gap-2">
            {summary.byCurrency.map((row) => (
              <div
                key={row.currency}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] px-3 py-2 text-xs tabular-nums"
              >
                <span className="font-bold text-slate-900 dark:text-white">{row.currency}</span>
                <span className="mx-2 text-slate-400">·</span>
                <span className="text-slate-600 dark:text-slate-300">
                  Open: <strong>{formatMinorUnits(row.openMinor)}</strong>
                </span>
                <span className="mx-2 text-slate-400">·</span>
                <span className="text-emerald-700 dark:text-emerald-400">
                  Paid: <strong>{formatMinorUnits(row.paidMinor)}</strong>
                </span>
              </div>
            ))}
          </div>
        )}

        {feedback && (
          <div
            role={feedback.kind === "error" ? "alert" : "status"}
            className={`mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
              feedback.kind === "error"
                ? "border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300"
                : "border-[#c7e2d3] bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200"
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss notification"
              className="opacity-70 hover:opacity-100"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Invoice Builder / Draft Editor */}
        {canWrite && (
          <form
            onSubmit={handleSubmit}
            className="mb-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {editingId
                    ? `Editing draft invoice ${editingNumber ?? ""}`
                    : "Create itemized invoice"}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Enter prices in standard decimal units (e.g. 49.50). Totals and taxes are
                  recomputed securely on the server.
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetBuilder}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <X size={13} /> Cancel edit
                </button>
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                <div className="flex items-center justify-between">
                  <label htmlFor="inv-customer">Customer *</label>
                  <button
                    type="button"
                    onClick={() => setShowNewCustomer((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    <UserPlus size={12} /> {showNewCustomer ? "Close" : "New customer"}
                  </button>
                </div>
                <select
                  id="inv-customer"
                  className="text-input"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  required
                >
                  <option value="">Select customer</option>
                  {(customersQuery.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.email})
                    </option>
                  ))}
                </select>
              </div>

              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Currency *
                <select
                  className="text-input"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                  required
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                <label htmlFor="inv-due">Due date *</label>
                <input
                  id="inv-due"
                  className="text-input"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  required
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {DUE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setDueDate(addDaysIso(p.days))}
                      className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:border-emerald-500"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                <label htmlFor="inv-tax">Tax rate (%)</label>
                <input
                  id="inv-tax"
                  className="text-input tabular-nums"
                  type="number"
                  min={0}
                  max={50}
                  step="0.01"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {TAX_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => setTaxPercent(p.value)}
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                        taxPercent === p.value
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {showNewCustomer && (
              <div className="mt-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5">
                <div className="mb-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Quick-add customer
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  <input
                    className="text-input"
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                    placeholder="Full name or company"
                  />
                  <input
                    className="text-input"
                    type="email"
                    value={newCustEmail}
                    onChange={(e) => setNewCustEmail(e.target.value)}
                    placeholder="Billing email"
                  />
                  <input
                    className="text-input"
                    value={newCustPhone}
                    onChange={(e) => setNewCustPhone(e.target.value)}
                    placeholder="Phone (optional)"
                  />
                  <input
                    className="text-input uppercase"
                    maxLength={2}
                    value={newCustCountry}
                    onChange={(e) => setNewCustCountry(e.target.value.toUpperCase())}
                    placeholder="Country (GH)"
                  />
                  <button
                    type="button"
                    disabled={createCustomerMutation.isPending || !newCustName.trim() || !newCustEmail.trim()}
                    onClick={handleCreateCustomer}
                    className="button button-primary"
                  >
                    {createCustomerMutation.isPending ? "Saving…" : "Add customer"}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Line items *
                </span>
                <button
                  type="button"
                  className="text-action"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      { description: "", quantity: "1", unitPriceMajor: "" },
                    ])
                  }
                >
                  <Plus size={13} /> Add line
                </button>
              </div>
              {items.map((row, idx) => {
                const minorUnitPreview = majorToMinor(row.unitPriceMajor);
                return (
                  <div key={idx} className="grid gap-2 md:grid-cols-[1fr_90px_200px_auto]">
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
                      step={1}
                      value={row.quantity}
                      onChange={(e) => updateItem(idx, { quantity: e.target.value })}
                      placeholder="Qty"
                      required
                    />
                    <div>
                      <input
                        className="text-input tabular-nums"
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={row.unitPriceMajor}
                        onChange={(e) => updateItem(idx, { unitPriceMajor: e.target.value })}
                        placeholder={`Price (${currency}) e.g. 49.50`}
                        required
                      />
                      {minorUnitPreview > 0 && (
                        <small className="block pt-0.5 text-[10px] text-slate-500 tabular-nums">
                          {minorUnitPreview.toLocaleString()} minor units
                        </small>
                      )}
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove line item"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="h-9 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Invoice notes / PO reference / payment terms
                <textarea
                  rows={2}
                  className="text-input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={500}
                  placeholder="Thank you for your business. Reference PO #..."
                />
              </label>
              <div className="flex flex-col justify-end rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-xs tabular-nums">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Subtotal</span>
                  <span>
                    {formatMinorUnits(String(subtotalMinor))} {currency}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Tax ({taxPercent || 0}%)</span>
                  <span>
                    {formatMinorUnits(String(taxMinor))} {currency}
                  </span>
                </div>
                <div className="mt-1.5 flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  <span>Total due</span>
                  <span>
                    {formatMinorUnits(String(totalMinor))} {currency}
                  </span>
                </div>
              </div>
            </div>

            {!editingId && (
              <div className="mt-3 flex flex-wrap gap-2">
                {ALL_METHODS.map((m) => (
                  <label
                    key={m}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <input
                      type="checkbox"
                      checked={enabledMethods.includes(m)}
                      onChange={() =>
                        setEnabledMethods((prev) =>
                          prev.includes(m) ? prev.filter((item) => item !== m) : [...prev, m]
                        )
                      }
                      className="accent-emerald-600"
                    />
                    {m.replaceAll("_", " ")}
                  </label>
                ))}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
              {!editingId ? (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={issueImmediately}
                    onChange={(e) => setIssueImmediately(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  Issue immediately and generate hosted checkout link
                </label>
              ) : (
                <span className="text-xs text-slate-500">
                  Updating draft keeps status as Draft until issued.
                </span>
              )}
              <button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending}
                className="button button-primary"
              >
                <ReceiptText size={15} />
                {editingId
                  ? updateMutation.isPending
                    ? "Saving…"
                    : "Save draft changes"
                  : createMutation.isPending
                    ? "Creating…"
                    : issueImmediately
                      ? "Create & issue invoice"
                      : "Save as draft"}
              </button>
            </div>
          </form>
        )}

        {/* Invoices Table */}
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              {(["all", "draft", "open", "overdue", "paid", "void"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilter(status)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize ${
                    filter === status
                      ? status === "overdue"
                        ? "bg-amber-600 text-white"
                        : "bg-emerald-600 text-white"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search invoice, customer…"
                  className="text-input pl-8 py-1.5 text-xs w-56"
                />
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {filtered.length} invoice{filtered.length === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          {invoicesQuery.isPending && <div className="table-state">Loading invoices…</div>}
          {invoicesQuery.isError && (
            <div className="table-state table-error">{invoicesQuery.error.message}</div>
          )}
          {invoicesQuery.data && filtered.length === 0 && (
            <div className="table-state">No invoices match this filter.</div>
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
                        <small>
                          {inv.items.length} line item{inv.items.length === 1 ? "" : "s"}
                        </small>
                      </td>
                      <td>
                        <strong>{inv.customerName}</strong>
                        <small>{inv.customerEmail}</small>
                      </td>
                      <td className="tabular-nums">
                        <div>{inv.dueDate}</div>
                        {inv.isOverdue && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            <AlertCircle size={10} /> Overdue
                          </span>
                        )}
                      </td>
                      <td className="tabular-nums font-semibold">
                        {formatMinorUnits(inv.totalMinor)} {inv.currency}
                      </td>
                      <td>
                        <StatusBadge
                          status={(inv.isOverdue ? "pending" : inv.status) as "pending"}
                        />
                        {inv.isOverdue && (
                          <span className="ml-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            Overdue
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="text-action"
                            title="Preview or print PDF invoice"
                          >
                            <Eye size={13} /> PDF
                          </button>

                          {inv.checkoutSessionId && inv.status !== "void" && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(
                                    inv.id,
                                    `${window.location.origin}/checkout/${inv.checkoutSessionId}`
                                  )
                                }
                                className="text-action"
                              >
                                {copiedId === inv.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedId === inv.id ? "Copied" : "Link"}
                              </button>
                              <a
                                href={`/checkout/${inv.checkoutSessionId}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-action"
                              >
                                <ExternalLink size={13} /> Pay
                              </a>
                            </>
                          )}

                          {canWrite && inv.status === "open" && (
                            <button
                              type="button"
                              onClick={() => remindMutation.mutate(inv.id)}
                              className="text-action"
                            >
                              <Mail size={13} /> Remind
                            </button>
                          )}

                          {canWrite && inv.status === "draft" && (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditingDraft(inv)}
                                className="text-action"
                              >
                                <Pencil size={13} /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => issueMutation.mutate(inv.id)}
                                className="text-action"
                              >
                                <Send size={13} /> Issue
                              </button>
                            </>
                          )}

                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => duplicateMutation.mutate(inv.id)}
                              className="text-action"
                              title="Duplicate into a new draft"
                            >
                              <CopyPlus size={13} /> Clone
                            </button>
                          )}

                          {canWrite && (inv.status === "draft" || inv.status === "open") && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setMarkPaidTarget(inv);
                                  setMarkPaidRef("");
                                  setMarkPaidNote("");
                                }}
                                className="text-action"
                              >
                                <CheckCircle2 size={13} /> Mark paid
                              </button>
                              <button
                                type="button"
                                onClick={() => voidMutation.mutate(inv.id)}
                                className="text-action text-danger"
                              >
                                <Ban size={13} /> Void
                              </button>
                            </>
                          )}

                          {canWrite && inv.status === "draft" && (
                            confirmDeleteId === inv.id ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => deleteMutation.mutate(inv.id)}
                                  className="font-semibold text-red-600 dark:text-red-400 hover:underline"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="text-slate-500 hover:underline"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(inv.id)}
                                className="text-action text-danger"
                                title="Delete draft"
                              >
                                <Trash2 size={13} />
                              </button>
                            )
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

      {/* Print / PDF Invoice & Receipt Preview Modal */}
      {previewInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px] print:static print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
          aria-label={`Invoice ${previewInvoice.invoiceNumber}`}
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-8 text-slate-900 shadow-2xl print:max-h-none print:border-0 print:shadow-none">
            <div className="mb-6 flex items-start justify-between gap-4 print:hidden">
              <div className="text-xs font-medium text-slate-500">
                Print-ready invoice preview (save as PDF via browser print dialog)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Printer size={14} /> Print / PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label="Close invoice preview"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="flex items-start justify-between border-b border-slate-200 pb-5">
              <div>
                <div className="text-xs font-bold uppercase tracking-widest text-emerald-700">
                  {merchantName}
                </div>
                <h2 className="mt-1 text-2xl font-bold text-slate-900">
                  {previewInvoice.status === "paid" ? "RECEIPT" : "INVOICE"}
                </h2>
                <div className="mt-1 font-mono text-sm text-slate-600">
                  {previewInvoice.invoiceNumber}
                </div>
              </div>
              <div className="text-right">
                <span
                  className={`inline-block rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                    previewInvoice.status === "paid"
                      ? "bg-emerald-100 text-emerald-800"
                      : previewInvoice.isOverdue
                        ? "bg-amber-100 text-amber-800"
                        : previewInvoice.status === "void"
                          ? "bg-slate-200 text-slate-600"
                          : "bg-cyan-100 text-cyan-800"
                  }`}
                >
                  {previewInvoice.isOverdue ? "Overdue" : previewInvoice.status}
                </span>
                <div className="mt-2 text-xs text-slate-500">
                  Due: <strong className="text-slate-800">{previewInvoice.dueDate}</strong>
                </div>
                {previewInvoice.paidAt && (
                  <div className="text-xs text-emerald-700">
                    Paid: {previewInvoice.paidAt.slice(0, 10)}
                  </div>
                )}
              </div>
            </div>

            <div className="my-5 grid gap-4 sm:grid-cols-2 text-xs">
              <div>
                <div className="font-semibold uppercase tracking-wider text-slate-400">Bill to</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {previewInvoice.customerName}
                </div>
                <div className="text-slate-600">{previewInvoice.customerEmail}</div>
                {previewInvoice.customerPhone && (
                  <div className="text-slate-600">{previewInvoice.customerPhone}</div>
                )}
                {previewInvoice.customerCountry && (
                  <div className="text-slate-500">{previewInvoice.customerCountry}</div>
                )}
              </div>
              <div className="sm:text-right">
                <div className="font-semibold uppercase tracking-wider text-slate-400">Issued</div>
                <div className="mt-1 text-slate-800">
                  {previewInvoice.createdAt.slice(0, 10)}
                </div>
                <div className="mt-2 font-semibold uppercase tracking-wider text-slate-400">
                  Currency
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-800">
                  {previewInvoice.currency}
                </div>
              </div>
            </div>

            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-2">Description</th>
                  <th className="py-2.5 px-2 text-right">Qty</th>
                  <th className="py-2.5 px-2 text-right">Unit price</th>
                  <th className="py-2.5 px-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewInvoice.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 px-2 text-slate-800">{item.description}</td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-slate-600">
                      {item.quantity}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-slate-600">
                      {formatMinorUnits(item.unitPriceMinor)}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums font-medium text-slate-900">
                      {formatMinorUnits(item.lineTotalMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-5 flex justify-end">
              <div className="w-64 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>
                    {formatMinorUnits(previewInvoice.subtotalMinor)} {previewInvoice.currency}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Tax ({(previewInvoice.taxRateBps / 100).toFixed(2)}%)</span>
                  <span>
                    {formatMinorUnits(previewInvoice.taxMinor)} {previewInvoice.currency}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-300 pt-2 text-base font-bold text-slate-900">
                  <span>Total</span>
                  <span>
                    {formatMinorUnits(previewInvoice.totalMinor)} {previewInvoice.currency}
                  </span>
                </div>
              </div>
            </div>

            {previewInvoice.notes && (
              <div className="mt-6 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 whitespace-pre-wrap">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Notes &amp; terms
                </div>
                {previewInvoice.notes}
              </div>
            )}

            {previewInvoice.checkoutSessionId && previewInvoice.status === "open" && (
              <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="font-semibold">Pay securely online:</div>
                <div className="mt-0.5 break-all font-mono text-[11px]">
                  {`${window.location.origin}/checkout/${previewInvoice.checkoutSessionId}`}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mark Paid Modal */}
      {markPaidTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Record manual payment
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Mark <strong>{markPaidTarget.invoiceNumber}</strong> (
                  {formatMinorUnits(markPaidTarget.totalMinor)} {markPaidTarget.currency}) as paid
                  off-platform. Any active checkout link will be closed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarkPaidTarget(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Bank / cash reference (optional)
              <input
                className="text-input mt-1"
                value={markPaidRef}
                onChange={(e) => setMarkPaidRef(e.target.value)}
                placeholder="e.g. WIRE-2026-8812"
                maxLength={120}
              />
            </label>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Note (optional)
              <textarea
                rows={2}
                className="text-input mt-1"
                value={markPaidNote}
                onChange={(e) => setMarkPaidNote(e.target.value)}
                placeholder="Received via direct deposit"
                maxLength={300}
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMarkPaidTarget(null)}
                className="button button-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={markPaidMutation.isPending}
                onClick={() =>
                  markPaidMutation.mutate({
                    id: markPaidTarget.id,
                    reference: markPaidRef.trim() || undefined,
                    note: markPaidNote.trim() || undefined,
                  })
                }
                className="button button-primary"
              >
                {markPaidMutation.isPending ? "Saving…" : "Confirm paid"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reminder Email Draft Modal */}
      {reminderDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px] print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Payment reminder draft
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Logged in the audit chain for <strong>{reminderDraft.recipientEmail}</strong>. Copy
                  or open in your email client to send.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReminderDraft(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2">
                <span className="text-slate-400">Subject: </span>
                <strong className="text-slate-900 dark:text-white">{reminderDraft.subject}</strong>
              </div>
              <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 font-sans text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {reminderDraft.body}
              </pre>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  void copyText("reminder-body", `${reminderDraft.subject}\n\n${reminderDraft.body}`)
                }
                className="button button-secondary"
              >
                {copiedId === "reminder-body" ? <Check size={14} /> : <Copy size={14} />}
                {copiedId === "reminder-body" ? "Copied" : "Copy message"}
              </button>
              <a
                href={`mailto:${encodeURIComponent(reminderDraft.recipientEmail)}?subject=${encodeURIComponent(
                  reminderDraft.subject
                )}&body=${encodeURIComponent(reminderDraft.body)}`}
                className="button button-primary"
              >
                <Mail size={14} /> Open in email app
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
