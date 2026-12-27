import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { portalApi, type SupportedPaymentMethod } from "./api";
import { formatMinorUnits } from "./format";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import { ThemeToggleButton } from "./theme-context";

const RAIL_LABELS: Record<SupportedPaymentMethod, string> = {
  card: "Card (Visa / Mastercard / Amex / Verve)",
  mobile_money: "Mobile Money (MTN / Telecel / AirtelTigo / M-Pesa)",
  bank_transfer: "Bank Transfer (Instant / ACH / SEPA / SWIFT)",
  digital_wallet: "Digital Wallet (Apple Pay / Google Pay / PayPal)",
  ussd: "USSD dial code",
  qr: "QR code (SmartPay / EMVCo)",
  tap: "Tap to pay (NFC Contactless)",
  smartpay_wallet: "SmartPay Wallet balance",
};

export default function CheckoutExperience() {
  const location = useLocation();
  const isDemo = location.pathname === "/checkout/demo";
  const isLink = location.pathname.startsWith("/pay/");
  const isSession = location.pathname.startsWith("/checkout/") && !isDemo;
  const identifier = isLink
    ? location.pathname.replace(/^\/pay\//, "").split("/")[0]
    : isSession
      ? location.pathname.replace(/^\/checkout\//, "").split("/")[0]
      : "";

  const [selectedRail, setSelectedRail] = useState<SupportedPaymentMethod | "">("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerCountry, setCustomerCountry] = useState("");
  const [openAmount, setOpenAmount] = useState("");
  const [receipt, setReceipt] = useState<{
    transactionId: string;
    status: string;
    provider: string;
    amount: number;
    currency: string;
    failureReason?: string;
    fraudDecision?: string;
    fraudScore?: number;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const sessionQuery = useQuery({
    queryKey: ["public-checkout", identifier],
    queryFn: () => portalApi.getPublicCheckout(identifier),
    enabled: isSession && Boolean(identifier),
    retry: false,
  });

  const linkQuery = useQuery({
    queryKey: ["public-link", identifier],
    queryFn: () => portalApi.getPublicPaymentLink(identifier),
    enabled: isLink && Boolean(identifier),
    retry: false,
  });

  const payMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRail) throw new Error("Choose a payment method.");
      if (!customerEmail.trim()) throw new Error("Enter your email address for the receipt.");
      if (customerCountry.trim().length !== 2) {
        throw new Error("Enter a 2-letter country code (for example GH, NG, US, GB).");
      }
      if (isSession) {
        return portalApi.payPublicCheckout(identifier, {
          paymentMethod: selectedRail,
          customerEmail: customerEmail.trim(),
          customerCountry: customerCountry.trim().toUpperCase(),
        });
      }
      const link = linkQuery.data!;
      const amountMinor = link.amountMinor ? Number(link.amountMinor) : Number(openAmount);
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        throw new Error("Enter a valid positive amount in minor units.");
      }
      return portalApi.payPublicPaymentLink(identifier, {
        paymentMethod: selectedRail,
        customerEmail: customerEmail.trim(),
        customerCountry: customerCountry.trim().toUpperCase(),
        amountMinor,
      });
    },
    onSuccess: (resp) => {
      setReceipt({
        transactionId: resp.result.transactionId,
        status: resp.result.status,
        provider: resp.result.provider,
        amount: resp.result.amount,
        currency: resp.result.currency,
        failureReason: resp.result.failureReason,
        fraudDecision: resp.result.fraudDecision,
        fraudScore: resp.result.fraudScore,
      });
      setFormError(null);
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : "Payment could not be processed."),
  });

  const shellHeader = (badgeText: string) => (
    <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
      <Link to="/" className="inline-flex items-center gap-3">
        <SmartPayLogo size="sm" variant="light" />
        <span className="hidden border-l border-slate-200 pl-3 text-xs font-medium text-slate-500 sm:inline dark:border-slate-700 dark:text-slate-400">
          Hosted Checkout
        </span>
      </Link>
      <div className="flex items-center gap-3">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#059669] dark:text-emerald-400">
          {badgeText}
        </span>
        <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
      </div>
    </header>
  );

  if (isDemo) {
    return (
      <main className="min-h-screen bg-[#f7f8fa] text-[#0b1220] dark:bg-[#08101e] dark:text-slate-100">
        {shellHeader("Preview")}
        <div className="mx-auto grid max-w-5xl gap-8 px-6 py-14 md:grid-cols-2">
          <section className="space-y-5">
            <SmartPayLogo size="md" layout="stacked" variant="light" showTagline />
            <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-3xl font-bold tracking-tight">
              SmartPay hosted checkout
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Sign in to generate live payment links and checkout sessions backed by PostgreSQL, atomic double-entry accounting, and deterministic risk scoring.
            </p>
            <div className="border border-slate-200 bg-white p-5 text-sm dark:border-slate-800 dark:bg-[#0d1829]">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                Sample merchant
              </div>
              <div className="mt-1 font-semibold">Northstar Goods Ltd</div>
            </div>
          </section>
          <section className="border border-slate-200 bg-white p-7 dark:border-slate-800 dark:bg-[#0d1829]">
            <Clock3 size={22} className="text-[#059669] dark:text-emerald-400" />
            <h2 className="mt-4 font-['Plus_Jakarta_Sans',sans-serif] text-lg font-bold">
              Awaiting checkout session
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Open any payment link generated in Accept Payments or Invoices to complete a live checkout.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Link
                to="/login"
                className="inline-flex h-10 w-full items-center justify-center rounded-[5px] bg-[#059669] px-4 text-sm font-semibold text-white hover:bg-[#047857]"
              >
                Sign in to SmartPay
              </Link>
              <Link
                to="/"
                className="inline-flex h-10 w-full items-center justify-center rounded-[5px] border border-slate-200 bg-white px-4 text-sm font-semibold text-[#0b1220] hover:border-[#0b1220] dark:border-slate-700 dark:bg-transparent dark:text-slate-200"
              >
                Return to front page
              </Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const isLoading = isSession ? sessionQuery.isPending : linkQuery.isPending;
  const loadError = isSession ? sessionQuery.error : linkQuery.error;
  const data = isSession ? sessionQuery.data : linkQuery.data;

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[#f6f8fa] text-slate-900 dark:bg-[#08101e] dark:text-slate-100">
        {shellHeader("Verifying")}
        <div className="mx-auto my-24 max-w-md text-center text-sm text-slate-500 dark:text-slate-400">
          Verifying payment request…
        </div>
      </main>
    );
  }

  if (loadError || !data) {
    return (
      <main className="min-h-screen bg-[#f6f8fa] text-slate-900 dark:bg-[#08101e] dark:text-slate-100">
        {shellHeader("Unavailable")}
        <div className="mx-auto max-w-lg px-6 py-16">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
            <AlertTriangle size={24} className="text-amber-500" />
            <h1 className="mt-4 text-xl font-bold">Checkout link unavailable</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              {loadError instanceof Error ? loadError.message : "This checkout link could not be verified."}
            </p>
            <Link
              to="/login"
              className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
            >
              <ArrowLeft size={15} /> Return to SmartPay
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const merchantName = data.merchantName;
  const environment = data.environment;
  const currency = data.currency;
  const amountMinor = data.amountMinor;
  const enabledMethods = data.enabledMethods;
  const title = isSession ? sessionQuery.data!.description : linkQuery.data!.title;
  const closed = isSession
    ? sessionQuery.data!.status !== "open"
    : !linkQuery.data!.active || linkQuery.data!.expired;
  const closedReason = isSession
    ? `This checkout session is ${sessionQuery.data!.status}.`
    : linkQuery.data!.expired
      ? "This payment link has expired."
      : "This payment link is currently paused.";

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    payMutation.mutate();
  }

  return (
    <main className="min-h-screen bg-[#f6f8fa] text-slate-900 dark:bg-[#08101e] dark:text-slate-100">
      {shellHeader(environment === "live" ? "Live" : "Sandbox")}

      <div className="mx-auto grid max-w-5xl gap-8 px-6 py-10 md:grid-cols-[1fr_1.05fr]">
        <section className="space-y-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
              {merchantName}
            </p>
            <h1 className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-3xl font-bold tracking-tight">
              {title}
            </h1>
            {data.description && isLink && (
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{data.description}</p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Total due</span>
            <p className="mt-1 font-['Plus_Jakarta_Sans',sans-serif] text-3xl font-extrabold tabular-nums">
              {amountMinor ? `${formatMinorUnits(amountMinor)} ${currency}` : `Open amount · ${currency}`}
            </p>
            <dl className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Accepted rails</dt>
                <dd className="font-medium capitalize text-right">
                  {enabledMethods.map((m) => m.replaceAll("_", " ")).join(", ")}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">Verification</dt>
                <dd className="font-medium">SmartPay Risk &amp; Atomic Ledger</dd>
              </div>
            </dl>
          </div>
        </section>

        <section
          className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          aria-label="Payment form"
        >
          {receipt ? (
            <div className="space-y-4">
              {receipt.status === "failed" ? (
                <AlertTriangle size={28} className="text-red-500" />
              ) : receipt.status === "pending" ? (
                <Clock3 size={28} className="text-amber-500" />
              ) : (
                <CheckCircle2 size={28} className="text-emerald-500" />
              )}
              <h2 className="text-xl font-bold">
                {receipt.status === "captured"
                  ? "Payment confirmed"
                  : receipt.status === "pending"
                    ? "Held for security review"
                    : "Payment declined"}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {receipt.failureReason
                  ? receipt.failureReason
                  : receipt.status === "pending"
                    ? "Our risk engine flagged this payment for manual merchant review before capture."
                    : "Your transaction has been recorded atomically in the merchant ledger."}
              </p>
              <dl className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Reference</dt>
                  <dd className="font-mono font-semibold">{receipt.transactionId}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Amount</dt>
                  <dd className="font-semibold tabular-nums">
                    {formatMinorUnits(String(receipt.amount))} {receipt.currency}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Processor</dt>
                  <dd className="font-medium">{receipt.provider}</dd>
                </div>
                {receipt.fraudScore !== undefined && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Risk score</dt>
                    <dd className="font-medium tabular-nums">
                      {receipt.fraudScore} / 100 ({receipt.fraudDecision})
                    </dd>
                  </div>
                )}
              </dl>
              <Link
                className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                to="/login"
              >
                <ArrowLeft size={15} /> Back to SmartPay
              </Link>
            </div>
          ) : closed ? (
            <div className="space-y-3">
              <Clock3 size={24} className="text-slate-400" />
              <h2 className="text-lg font-bold">Payment unavailable</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">{closedReason}</p>
              <Link
                className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                to="/login"
              >
                <ArrowLeft size={15} /> Return to SmartPay
              </Link>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">Complete your payment</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Protected by SmartPay server-side fraud rules and idempotent ledger posting.
                </p>
              </div>
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  {formError}
                </div>
              )}
              {!amountMinor && (
                <label className="grid gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Amount ({currency} minor units) *
                  <input
                    className="text-input tabular-nums"
                    type="number"
                    min={1}
                    step={1}
                    value={openAmount}
                    onChange={(e) => setOpenAmount(e.target.value)}
                    placeholder="5000"
                    required
                  />
                </label>
              )}
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Select payment method *
                </legend>
                <div className="grid gap-2">
                  {enabledMethods.map((method) => (
                    <label
                      key={method}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm transition ${
                        selectedRail === method
                          ? "border-emerald-500 bg-emerald-50 font-semibold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="rail"
                        value={method}
                        checked={selectedRail === method}
                        onChange={() => setSelectedRail(method)}
                        className="accent-emerald-600"
                      />
                      {RAIL_LABELS[method] ?? method}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Email address *
                <input
                  className="text-input"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="you@company.com"
                  required
                />
              </label>
              <label className="grid gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Country code (2-letter ISO) *
                <input
                  className="text-input uppercase"
                  maxLength={2}
                  value={customerCountry}
                  onChange={(e) => setCustomerCountry(e.target.value.toUpperCase())}
                  placeholder="GH"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={payMutation.isPending}
                className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 px-4 text-sm font-bold text-white transition hover:brightness-105 disabled:opacity-60"
              >
                {payMutation.isPending ? "Verifying payment…" : "Pay now"}
              </button>
              <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-500" />
                <span>
                  {environment === "live"
                    ? "Encrypted live settlement via configured SmartPay rails."
                    : "Sandbox mode — no real funds are moved. Transactions are posted atomically in Cloud SQL."}
                </span>
              </p>
            </form>
          )}
        </section>
      </div>

      <footer className="mx-auto flex max-w-5xl items-center justify-center gap-2 px-6 py-8 text-xs text-slate-500 dark:text-slate-400">
        <ShieldCheck size={14} className="text-emerald-500" />
        SmartPay Checkout · Server-verified amount, currency, and risk evaluation
      </footer>
    </main>
  );
}
