import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, CreditCard, ExternalLink, Link2, Play, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  portalApi,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];
const PAYMENT_METHODS: Array<{ id: SupportedPaymentMethod; label: string; note: string }> = [
  { id: "card", label: "Card", note: "Visa / Mastercard / Amex / Verve" },
  { id: "mobile_money", label: "Mobile money", note: "MTN / Telecel / AirtelTigo / M-Pesa" },
  { id: "bank_transfer", label: "Bank transfer", note: "Instant / ACH / SEPA / SWIFT" },
  { id: "digital_wallet", label: "Digital wallet", note: "Apple Pay / Google Pay / PayPal" },
  { id: "ussd", label: "USSD", note: "Bank & carrier dial-code" },
  { id: "qr", label: "QR code", note: "SmartPay / EMVCo scan-to-pay" },
  { id: "tap", label: "Tap to pay", note: "NFC contactless POS" },
  { id: "smartpay_wallet", label: "SmartPay Wallet", note: "Instant internal balance" },
];

type Tab = "links" | "sessions" | "record";

export default function AcceptPaymentsPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("links");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Payment Link form state — explicit choices required (no silent financial defaults)
  const [linkTitle, setLinkTitle] = useState("");
  const [linkDesc, setLinkDesc] = useState("");
  const [linkCurrency, setLinkCurrency] = useState<SupportedCurrency | "">("");
  const [linkAmount, setLinkAmount] = useState("");
  const [linkMethods, setLinkMethods] = useState<SupportedPaymentMethod[]>([]);
  const [linkReusable, setLinkReusable] = useState(true);
  const [linkExpiryDays, setLinkExpiryDays] = useState("");

  // Checkout session form state
  const [csDesc, setCsDesc] = useState("");
  const [csCurrency, setCsCurrency] = useState<SupportedCurrency | "">("");
  const [csAmount, setCsAmount] = useState("");
  const [csEmail, setCsEmail] = useState("");
  const [csMethods, setCsMethods] = useState<SupportedPaymentMethod[]>([]);
  const [csExpiryMins, setCsExpiryMins] = useState("");

  // Record payment form state (hits atomic ledger + fraud engine directly)
  const [payAmount, setPayAmount] = useState("");
  const [payCurrency, setPayCurrency] = useState<SupportedCurrency | "">("");
  const [payMethod, setPayMethod] = useState<SupportedPaymentMethod | "">("");
  const [payDesc, setPayDesc] = useState("");
  const [payEmail, setPayEmail] = useState("");
  const [payCountry, setPayCountry] = useState("");

  const linksQuery = useQuery({
    queryKey: ["payment-links"],
    queryFn: portalApi.getPaymentLinks,
  });

  const sessionsQuery = useQuery({
    queryKey: ["checkout-sessions"],
    queryFn: portalApi.getCheckoutSessions,
  });

  const createLinkMutation = useMutation({
    mutationFn: portalApi.createPaymentLink,
    onSuccess: (link) => {
      setFeedback({ kind: "success", text: `Payment link "${link.title}" created at /pay/${link.slug}.` });
      setLinkTitle("");
      setLinkDesc("");
      setLinkAmount("");
      setLinkMethods([]);
      setLinkExpiryDays("");
      void queryClient.invalidateQueries({ queryKey: ["payment-links"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to create link." }),
  });

  const toggleLinkMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => portalApi.togglePaymentLink(id, active),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["payment-links"] }),
  });

  const createSessionMutation = useMutation({
    mutationFn: portalApi.createCheckoutSession,
    onSuccess: (created) => {
      setFeedback({ kind: "success", text: `Checkout session created: /checkout/${created.id}` });
      setCsDesc("");
      setCsAmount("");
      setCsEmail("");
      setCsMethods([]);
      setCsExpiryMins("");
      void queryClient.invalidateQueries({ queryKey: ["checkout-sessions"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to create session." }),
  });

  const recordPaymentMutation = useMutation({
    mutationFn: async () => {
      if (!payCurrency || !payMethod) throw new Error("Choose both a currency and payment rail.");
      const amountMinor = Number(payAmount);
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        throw new Error("Enter a positive whole-number amount in minor units.");
      }
      return portalApi.initiatePayment(
        {
          idempotencyKey: `ui_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          merchantId: session.selectedMerchantId,
          amount: amountMinor,
          currency: payCurrency,
          paymentMethod: payMethod,
          description: payDesc.trim() || undefined,
          ...(payEmail.trim() ? { customerEmail: payEmail.trim() } : {}),
          ...(payCountry.trim() ? { customerCountry: payCountry.trim().toUpperCase() } : {}),
        } as Parameters<typeof portalApi.initiatePayment>[0],
        session.csrfToken
      );
    },
    onSuccess: (resp) => {
      const r = resp.result;
      setFeedback({
        kind: r.status === "failed" ? "error" : "success",
        text: `Transaction ${r.transactionId} ${r.status} via ${r.provider}${r.failureReason ? ` — ${r.failureReason}` : ""}.`,
      });
      setPayAmount("");
      setPayDesc("");
      void queryClient.invalidateQueries({ queryKey: ["merchant-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["ledger"] });
      void queryClient.invalidateQueries({ queryKey: ["risk-evaluations"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Payment failed." }),
  });

  function toggleMethod(
    list: SupportedPaymentMethod[],
    setList: (next: SupportedPaymentMethod[]) => void,
    method: SupportedPaymentMethod
  ) {
    setList(list.includes(method) ? list.filter((m) => m !== method) : [...list, method]);
  }

  function copyPath(id: string, path: string) {
    const url = `${window.location.origin}${path}`;
    void navigator.clipboard.writeText(url);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  function handleLinkSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!linkTitle.trim() || !linkCurrency || linkMethods.length === 0) {
      setFeedback({ kind: "error", text: "Provide a title, currency, and at least one payment rail." });
      return;
    }
    const amountMinor = linkAmount.trim() ? Number(linkAmount) : null;
    if (amountMinor !== null && (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)) {
      setFeedback({ kind: "error", text: "Amount must be a positive integer in minor units, or leave blank for customer-entered amount." });
      return;
    }
    const expiresInDays = linkExpiryDays.trim() ? Number(linkExpiryDays) : null;
    if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
      setFeedback({ kind: "error", text: "Expiry days must be between 1 and 365." });
      return;
    }
    createLinkMutation.mutate({
      title: linkTitle.trim(),
      description: linkDesc.trim() || undefined,
      amountMinor,
      currency: linkCurrency,
      enabledMethods: linkMethods,
      reusable: linkReusable,
      expiresInDays,
    });
  }

  function handleSessionSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const amountMinor = Number(csAmount);
    const expiresInMinutes = Number(csExpiryMins);
    if (!csDesc.trim() || !csCurrency || csMethods.length === 0) {
      setFeedback({ kind: "error", text: "Provide a description, currency, and at least one payment rail." });
      return;
    }
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      setFeedback({ kind: "error", text: "Amount must be a positive integer in minor units." });
      return;
    }
    if (!Number.isInteger(expiresInMinutes) || expiresInMinutes < 5 || expiresInMinutes > 10080) {
      setFeedback({ kind: "error", text: "Expiry must be between 5 and 10080 minutes." });
      return;
    }
    createSessionMutation.mutate({
      amountMinor,
      currency: csCurrency,
      description: csDesc.trim(),
      enabledMethods: csMethods,
      customerEmail: csEmail.trim() || undefined,
      expiresInMinutes,
    });
  }

  const canWrite = session.scopes.includes("payments:write");

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="COLLECTIONS"
        title="Accept payments"
        description="Create hosted checkout sessions, shareable payment links, or run a live payment through SmartPay’s atomic ledger and fraud rules."
        actions={
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1a2e] p-0.5" role="tablist">
            {(
              [
                ["links", "Payment links"],
                ["sessions", "Checkout sessions"],
                ["record", "Record payment"],
              ] as Array<[Tab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setFeedback(null);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === id
                    ? "bg-emerald-600 dark:bg-emerald-600 text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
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

      {tab === "links" && (
        <div className="space-y-5">
          {canWrite && (
            <form onSubmit={handleLinkSubmit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Create shareable payment link</h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Customers pay at <code className="font-mono text-emerald-600 dark:text-emerald-400">/pay/:slug</code> across your chosen rails. Leave amount blank for open-amount links.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Link title *
                  <input className="text-input" value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} placeholder="Annual Pro Plan" required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Currency *
                  <select className="text-input" value={linkCurrency} onChange={(e) => setLinkCurrency(e.target.value as SupportedCurrency)} required>
                    <option value="">Select currency</option>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Fixed amount (minor units)
                  <input className="text-input tabular-nums" type="number" min={1} step={1} value={linkAmount} onChange={(e) => setLinkAmount(e.target.value)} placeholder="Blank = customer enters" />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Expires in days
                  <input className="text-input tabular-nums" type="number" min={1} max={365} value={linkExpiryDays} onChange={(e) => setLinkExpiryDays(e.target.value)} placeholder="No expiry" />
                </label>
              </div>
              <label className="mt-3 grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Customer note (optional)
                <input className="text-input" value={linkDesc} onChange={(e) => setLinkDesc(e.target.value)} placeholder="Displayed on the checkout screen" />
              </label>
              <fieldset className="mt-4">
                <legend className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">Enabled payment rails *</legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {PAYMENT_METHODS.map((m) => (
                    <label
                      key={m.id}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors ${
                        linkMethods.includes(m.id)
                          ? "border-[#176b4d] bg-[#f1f8f4] text-emerald-700 dark:text-emerald-300"
                          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] text-[#4f6259] hover:bg-[#f8faf9]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={linkMethods.includes(m.id)}
                        onChange={() => toggleMethod(linkMethods, setLinkMethods, m.id)}
                        className="accent-[#176b4d]"
                      />
                      <span>
                        <strong className="block font-semibold">{m.label}</strong>
                        <span className="text-[11px] text-[#73857c]">{m.note}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
                <label className="flex items-center gap-2 text-xs text-[#4f6259]">
                  <input type="checkbox" checked={linkReusable} onChange={(e) => setLinkReusable(e.target.checked)} className="accent-[#176b4d]" />
                  Reusable for multiple customers
                </label>
                <button type="submit" disabled={createLinkMutation.isPending} className="button button-primary">
                  <Plus size={15} /> {createLinkMutation.isPending ? "Creating…" : "Create payment link"}
                </button>
              </div>
            </form>
          )}

          <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Active & archived links</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{linksQuery.data?.length ?? 0} total</span>
            </div>
            {linksQuery.isPending && <div className="table-state">Loading payment links…</div>}
            {linksQuery.isError && <div className="table-state table-error">{linksQuery.error.message}</div>}
            {linksQuery.data?.length === 0 && (
              <div className="table-state">
                <Link2 size={20} className="mx-auto mb-2 text-[#73857c]" />
                No payment links created yet. Use the form above to generate your first shareable URL.
              </div>
            )}
            {linksQuery.data && linksQuery.data.length > 0 && (
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Amount</th>
                      <th>Rails</th>
                      <th>Uses</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linksQuery.data.map((link) => {
                      const path = `/pay/${link.slug}`;
                      return (
                        <tr key={link.id}>
                          <td>
                            <strong>{link.title}</strong>
                            <small className="font-mono">{path}</small>
                          </td>
                          <td className="tabular-nums">
                            {link.amountMinor ? `${formatMinorUnits(link.amountMinor)} ${link.currency}` : `Open · ${link.currency}`}
                          </td>
                          <td>{link.enabledMethods.map((m) => m.replaceAll("_", " ")).join(" · ")}</td>
                          <td className="tabular-nums">{link.paymentCount}</td>
                          <td>
                            <span className={link.active ? "text-xs font-medium text-emerald-600 dark:text-emerald-400" : "text-xs font-medium text-[#84948c]"}>
                              {link.active ? "Active" : "Paused"}
                            </span>
                          </td>
                          <td className="whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <button type="button" onClick={() => copyPath(link.id, path)} className="text-action">
                                {copiedId === link.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedId === link.id ? "Copied" : "Copy"}
                              </button>
                              <a href={path} target="_blank" rel="noreferrer" className="text-action">
                                <ExternalLink size={13} /> Open
                              </a>
                              {canWrite && (
                                <button
                                  type="button"
                                  onClick={() => toggleLinkMutation.mutate({ id: link.id, active: !link.active })}
                                  className="text-action"
                                >
                                  {link.active ? "Pause" : "Activate"}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "sessions" && (
        <div className="space-y-5">
          {canWrite && (
            <form onSubmit={handleSessionSubmit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Create one-off hosted checkout session</h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Sessions lock a verified amount and currency server-side with automatic expiration.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description *
                  <input className="text-input" value={csDesc} onChange={(e) => setCsDesc(e.target.value)} placeholder="Order #1042" required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Currency *
                  <select className="text-input" value={csCurrency} onChange={(e) => setCsCurrency(e.target.value as SupportedCurrency)} required>
                    <option value="">Select currency</option>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Amount (minor units) *
                  <input className="text-input tabular-nums" type="number" min={1} step={1} value={csAmount} onChange={(e) => setCsAmount(e.target.value)} placeholder="15000" required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Expires in minutes *
                  <input className="text-input tabular-nums" type="number" min={5} max={10080} value={csExpiryMins} onChange={(e) => setCsExpiryMins(e.target.value)} placeholder="60" required />
                </label>
              </div>
              <label className="mt-3 grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Customer email (optional)
                <input className="text-input" type="email" value={csEmail} onChange={(e) => setCsEmail(e.target.value)} placeholder="buyer@example.com" />
              </label>
              <fieldset className="mt-4">
                <legend className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">Enabled payment rails *</legend>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {PAYMENT_METHODS.map((m) => (
                    <label
                      key={m.id}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors ${
                        csMethods.includes(m.id)
                          ? "border-[#176b4d] bg-[#f1f8f4] text-emerald-700 dark:text-emerald-300"
                          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] text-[#4f6259]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={csMethods.includes(m.id)}
                        onChange={() => toggleMethod(csMethods, setCsMethods, m.id)}
                        className="accent-[#176b4d]"
                      />
                      <strong className="font-semibold">{m.label}</strong>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="mt-4 flex justify-end border-t border-slate-100 dark:border-slate-800 pt-4">
                <button type="submit" disabled={createSessionMutation.isPending} className="button button-primary">
                  <CreditCard size={15} /> {createSessionMutation.isPending ? "Creating…" : "Create checkout session"}
                </button>
              </div>
            </form>
          )}

          <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent checkout sessions</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{sessionsQuery.data?.length ?? 0} sessions</span>
            </div>
            {sessionsQuery.isPending && <div className="table-state">Loading sessions…</div>}
            {sessionsQuery.isError && <div className="table-state table-error">{sessionsQuery.error.message}</div>}
            {sessionsQuery.data?.length === 0 && <div className="table-state">No checkout sessions yet.</div>}
            {sessionsQuery.data && sessionsQuery.data.length > 0 && (
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Session</th>
                      <th>Amount</th>
                      <th>Rails</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionsQuery.data.map((cs) => {
                      const path = `/checkout/${cs.id}`;
                      return (
                        <tr key={cs.id}>
                          <td>
                            <strong>{cs.description}</strong>
                            <small className="font-mono">{cs.id}</small>
                          </td>
                          <td className="tabular-nums">{formatMinorUnits(cs.amountMinor)} {cs.currency}</td>
                          <td>{cs.enabledMethods.map((m) => m.replaceAll("_", " ")).join(" · ")}</td>
                          <td><StatusBadge status={cs.status as "pending"} /></td>
                          <td>
                            <div className="flex items-center gap-3">
                              <button type="button" onClick={() => copyPath(cs.id, path)} className="text-action">
                                {copiedId === cs.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedId === cs.id ? "Copied" : "Copy"}
                              </button>
                              <a href={path} target="_blank" rel="noreferrer" className="text-action">
                                <ExternalLink size={13} /> Open
                              </a>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "record" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFeedback(null);
            recordPaymentMutation.mutate();
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5"
        >
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Execute payment through atomic ledger</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Runs server-side fraud scoring, posts balanced debit/credit ledger entries, updates merchant balances, and opens a settlement batch in one PostgreSQL transaction. Use <code className="font-mono">test@fraud.invalid</code> to trigger an automated decline, or amounts above <code className="font-mono">500000</code> to queue a manual risk review.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Amount (minor units) *
              <input className="text-input tabular-nums" type="number" min={1} step={1} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="12500" required />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Currency *
              <select className="text-input" value={payCurrency} onChange={(e) => setPayCurrency(e.target.value as SupportedCurrency)} required>
                <option value="">Select currency</option>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Payment rail *
              <select className="text-input" value={payMethod} onChange={(e) => setPayMethod(e.target.value as SupportedPaymentMethod)} required>
                <option value="">Select rail</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Customer email
              <input className="text-input" type="email" value={payEmail} onChange={(e) => setPayEmail(e.target.value)} placeholder="customer@example.com" />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Country (2-letter ISO)
              <input className="text-input uppercase" maxLength={2} value={payCountry} onChange={(e) => setPayCountry(e.target.value.toUpperCase())} placeholder="GH" />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Description
              <input className="text-input" value={payDesc} onChange={(e) => setPayDesc(e.target.value)} placeholder="Subscription renewal" />
            </label>
          </div>
          <div className="mt-4 flex justify-end border-t border-slate-100 dark:border-slate-800 pt-4">
            <button type="submit" disabled={!canWrite || recordPaymentMutation.isPending} className="button button-primary">
              <Play size={14} /> {recordPaymentMutation.isPending ? "Processing…" : "Run payment"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
