import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Globe2,
  Lock,
  Plus,
  ReceiptText,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  portalApi,
  type SupportedCurrency,
  type WalletFxQuote,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

type HubTab = "fx" | "accounts" | "corridors" | "cards";

const ALL_CURRENCIES: SupportedCurrency[] = [
  "USD",
  "GBP",
  "EUR",
  "GHS",
  "NGN",
  "KES",
  "UGX",
  "ZAR",
];

const CURRENCY_META: Record<
  SupportedCurrency,
  { name: string; region: string; symbol: string }
> = {
  USD: { name: "US Dollar", region: "United States", symbol: "$" },
  GBP: { name: "British Pound", region: "United Kingdom", symbol: "£" },
  EUR: { name: "Euro", region: "European Union", symbol: "€" },
  GHS: { name: "Ghanaian Cedi", region: "Ghana", symbol: "GH₵" },
  NGN: { name: "Nigerian Naira", region: "Nigeria", symbol: "₦" },
  KES: { name: "Kenyan Shilling", region: "Kenya", symbol: "KSh" },
  UGX: { name: "Ugandan Shilling", region: "Uganda", symbol: "USh" },
  ZAR: { name: "South African Rand", region: "South Africa", symbol: "R" },
};

const GLOBAL_ACCOUNT_TEMPLATES: Array<{
  currency: "USD" | "GBP" | "EUR";
  railTitle: string;
  regionLabel: string;
  fields: Array<{ label: string; requirement: string }>;
  settlementNote: string;
  partnerHint: string;
}> = [
  {
    currency: "USD",
    railTitle: "US Dollar Account (ACH & Wire)",
    regionLabel: "United States · ACH / Domestic Wire",
    fields: [
      { label: "Routing Number (ABA)", requirement: "Issued upon partner activation" },
      { label: "Account Number", requirement: "Unique virtual checking number" },
      { label: "Account Type", requirement: "Checking" },
    ],
    settlementNote: "Receive freelance, SaaS, and marketplace USD payouts directly into your USD wallet.",
    partnerHint: "Requires Bridge, Currencycloud, or Stripe Treasury credentials for live US routing numbers.",
  },
  {
    currency: "GBP",
    railTitle: "British Pound Account (Faster Payments)",
    regionLabel: "United Kingdom · FPS / BACS",
    fields: [
      { label: "Sort Code", requirement: "6-digit UK sort code on activation" },
      { label: "Account Number", requirement: "8-digit UK account number" },
      { label: "Clearing Scheme", requirement: "Faster Payments" },
    ],
    settlementNote: "Accept UK client transfers and convert GBP straight to GHS, NGN, KES, or USD.",
    partnerHint: "Requires ClearBank, Currencycloud, or Bridge credentials for live UK sort codes.",
  },
  {
    currency: "EUR",
    railTitle: "Euro Account (SEPA Instant)",
    regionLabel: "European Union · SEPA Credit",
    fields: [
      { label: "IBAN", requirement: "Dedicated EU IBAN on activation" },
      { label: "BIC / SWIFT", requirement: "Partner bank identifier" },
      { label: "Clearing Scheme", requirement: "SEPA / SEPA Instant" },
    ],
    settlementNote: "Collect EUR invoices and payouts across the SEPA zone with zero intermediary guessing.",
    partnerHint: "Requires Currencycloud, Bridge, or ClearBank credentials for live EU IBAN issuance.",
  },
];

interface InternationalFxPageProps {
  initialTab?: HubTab;
}

export default function InternationalFxPage({ initialTab = "fx" }: InternationalFxPageProps) {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    merchantWallets,
    balancesHidden,
    toggleBalancesHidden,
    refetchWallets,
  } = useWalletBalance();

  const tabParam = searchParams.get("tab") as HubTab | null;
  const activeTab: HubTab =
    tabParam && ["fx", "accounts", "corridors", "cards"].includes(tabParam)
      ? tabParam
      : initialTab;

  const setTab = (next: HubTab) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  // Converter state
  const fromParam = searchParams.get("from")?.toUpperCase() as SupportedCurrency | undefined;
  const [sourceCurrency, setSourceCurrency] = useState<SupportedCurrency>(
    fromParam && ALL_CURRENCIES.includes(fromParam) ? fromParam : "USD"
  );
  const [targetCurrency, setTargetCurrency] = useState<SupportedCurrency>(
    fromParam === "GHS" ? "USD" : "GHS"
  );
  const [sourceAmount, setSourceAmount] = useState("100");
  const [quote, setQuote] = useState<WalletFxQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [rateBase, setRateBase] = useState<SupportedCurrency>("USD");
  const [corridorFilter, setCorridorFilter] = useState<"all" | "payout" | "collection">("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const canWrite = session.scopes.includes("payments:write");
  const canTransfer = session.scopes.includes("transfers:write");

  const ratesQuery = useQuery({
    queryKey: ["wallet-fx-rates"],
    queryFn: portalApi.getWalletFxRates,
    staleTime: 60_000,
  });

  const fxHistoryQuery = useQuery({
    queryKey: ["wallet-fx-history"],
    queryFn: portalApi.getWalletFxHistory,
  });

  const railsQuery = useQuery({
    queryKey: ["payment-rails"],
    queryFn: portalApi.getRails,
    staleTime: 120_000,
  });

  const sourceWallet = useMemo(
    () => merchantWallets.find((w) => w.currency === sourceCurrency) ?? null,
    [merchantWallets, sourceCurrency]
  );
  const targetWallet = useMemo(
    () => merchantWallets.find((w) => w.currency === targetCurrency) ?? null,
    [merchantWallets, targetCurrency]
  );

  const parsedSourceMinor = useMemo(() => {
    const val = Number(sourceAmount);
    if (!Number.isFinite(val) || val <= 0) return 0;
    return Math.round(val * 100);
  }, [sourceAmount]);

  // Debounced server FX quote
  useEffect(() => {
    if (activeTab !== "fx") return;
    if (parsedSourceMinor <= 0 || sourceCurrency === targetCurrency) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    const timer = window.setTimeout(() => {
      void portalApi
        .quoteWalletFx({
          sourceCurrency,
          targetCurrency,
          sourceAmountMinor: parsedSourceMinor,
        })
        .then((res) => {
          if (!cancelled) setQuote(res);
        })
        .catch(() => {
          if (!cancelled) setQuote(null);
        })
        .finally(() => {
          if (!cancelled) setQuoteLoading(false);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, parsedSourceMinor, sourceCurrency, targetCurrency]);

  const activateWalletMutation = useMutation({
    mutationFn: (currency: SupportedCurrency) =>
      portalApi.createWallet({
        ownerType: "merchant",
        currency,
        label: `${currency} Global Account`,
      }),
    onSuccess: async (wallet) => {
      setFeedback({
        kind: "success",
        text: `Activated ${wallet.currency} wallet (${wallet.walletNumber}).`,
      });
      await refetchWallets();
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not activate wallet.",
      });
    },
  });

  const convertMutation = useMutation({
    mutationFn: () => {
      if (!sourceWallet || !targetWallet) {
        throw new Error("Activate both source and target currency wallets before converting.");
      }
      if (parsedSourceMinor <= 0) {
        throw new Error("Enter a valid positive amount to convert.");
      }
      const idempKey = `fx-${crypto.randomUUID()}`;
      return portalApi.convertWalletFx(
        {
          sourceWalletId: sourceWallet.id,
          targetWalletId: targetWallet.id,
          sourceAmountMinor: parsedSourceMinor,
        },
        idempKey
      );
    },
    onSuccess: async (res) => {
      setFeedback({
        kind: "success",
        text: `Converted ${formatMinorUnits(res.conversion.sourceAmountMinor)} ${res.conversion.sourceCurrency} to ${formatMinorUnits(res.conversion.targetAmountMinor)} ${res.conversion.targetCurrency} (rate ${res.conversion.rateText}).`,
      });
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-fx-history"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "FX conversion failed.",
      });
    },
  });

  const handleFlip = () => {
    setSourceCurrency(targetCurrency);
    setTargetCurrency(sourceCurrency);
    setQuote(null);
  };

  const applyFraction = (fraction: number) => {
    if (!sourceWallet) return;
    const avail = Number(sourceWallet.availableMinor);
    if (!Number.isFinite(avail) || avail <= 0) return;
    const nextMinor = Math.floor(avail * fraction);
    setSourceAmount((nextMinor / 100).toFixed(2));
  };

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const filteredRails = useMemo(() => {
    const list = railsQuery.data ?? [];
    if (corridorFilter === "payout") return list.filter((r) => r.supportsPayout);
    if (corridorFilter === "collection") return list.filter((r) => r.supportsCheckout || r.supportsRecharge);
    return list;
  }, [railsQuery.data, corridorFilter]);

  const usdWallet = merchantWallets.find((w) => w.currency === "USD") ?? null;
  const eurWallet = merchantWallets.find((w) => w.currency === "EUR") ?? null;

  const ratesMap = ratesQuery.data?.ratesPerUsd;
  const spreadPct = ((ratesQuery.data?.spreadBps ?? 50) / 100).toFixed(2);
  const insufficientBalance =
    sourceWallet !== null && parsedSourceMinor > Number(sourceWallet.availableMinor);

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Global Banking & FX"
        title="Global accounts, FX & cards"
        description="Hold USD, GBP, EUR, and African currencies, convert instantly across your ledger wallets, manage receiving account details, and review card readiness."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleBalancesHidden}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {balancesHidden ? <Eye size={14} /> : <EyeOff size={14} />}
              {balancesHidden ? "Show balances" : "Hide balances"}
            </button>
            <Link
              to="/wallets/transfers"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              <Send size={13} />
              Send money
            </Link>
          </div>
        }
      />

      {/* Clean underline navigation tabs */}
      <div className="flex flex-wrap items-center gap-6 border-b border-slate-200 dark:border-slate-800">
        {(
          [
            { id: "fx", label: "FX Converter & Rates", icon: ArrowLeftRight },
            { id: "accounts", label: "Global Accounts (USD/GBP/EUR)", icon: Building2 },
            { id: "corridors", label: "Cross-Border Corridors", icon: Globe2 },
            { id: "cards", label: "Virtual Cards", icon: CreditCard },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 pb-3 text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                active
                  ? "border-emerald-600 text-slate-900 dark:border-emerald-400 dark:text-slate-50"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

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
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: FX Converter & Live Rate Board */}
      {activeTab === "fx" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Swap Calculator Card */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
                    Convert currency
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Instant atomic swap between your multi-currency wallets · {spreadPct}% spread
                  </p>
                </div>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {ratesQuery.data?.mode === "live" ? "Live FX feed" : "Indicative desk rate"}
                </span>
              </div>

              <div className="mt-5 space-y-3">
                {/* Source */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/70">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-500 dark:text-slate-400">You send</span>
                    <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {sourceWallet
                        ? `Available: ${maskAmount(formatMinorUnits(sourceWallet.availableMinor), balancesHidden)} ${sourceCurrency}`
                        : "Wallet not active"}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <select
                      aria-label="Source currency"
                      value={sourceCurrency}
                      onChange={(e) => setSourceCurrency(e.target.value as SupportedCurrency)}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {ALL_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label="Amount to send"
                      value={sourceAmount}
                      onChange={(e) => setSourceAmount(e.target.value)}
                      placeholder="0.00"
                      className="h-10 w-full bg-transparent text-right font-mono text-2xl font-bold tracking-tight tabular-nums text-slate-900 focus:outline-none dark:text-slate-50"
                    />
                  </div>
                  {sourceWallet && Number(sourceWallet.availableMinor) > 0 && (
                    <div className="mt-2.5 flex items-center justify-end gap-2 text-[11px] font-medium">
                      {[0.25, 0.5, 1].map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => applyFraction(f)}
                          className="rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-600 transition hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          {f === 1 ? "MAX" : `${Math.round(f * 100)}%`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Flip divider */}
                <div className="flex justify-center -my-1.5 relative z-10">
                  <button
                    type="button"
                    onClick={handleFlip}
                    aria-label="Swap source and target currencies"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition hover:border-emerald-500 hover:text-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5 rotate-90" />
                  </button>
                </div>

                {/* Target */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/70">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-500 dark:text-slate-400">You receive</span>
                    <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {targetWallet
                        ? `Balance: ${maskAmount(formatMinorUnits(targetWallet.availableMinor), balancesHidden)} ${targetCurrency}`
                        : "Wallet not active"}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <select
                      aria-label="Target currency"
                      value={targetCurrency}
                      onChange={(e) => setTargetCurrency(e.target.value as SupportedCurrency)}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {ALL_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <div className="w-full text-right font-mono text-2xl font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                      {quoteLoading
                        ? "…"
                        : sourceCurrency === targetCurrency
                          ? sourceAmount || "0.00"
                          : quote
                            ? formatMinorUnits(quote.targetAmountMinor)
                            : "0.00"}
                    </div>
                  </div>
                </div>
              </div>

              {/* Transparent quote breakdown */}
              <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Exchange rate</span>
                  <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {sourceCurrency === targetCurrency
                      ? `1 ${sourceCurrency} = 1.0000 ${targetCurrency}`
                      : quote
                        ? `1 ${sourceCurrency} = ${Number(quote.rateText).toFixed(4)} ${targetCurrency}`
                        : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">
                    Transparent conversion fee ({spreadPct}%)
                  </span>
                  <span className="font-mono font-medium tabular-nums text-slate-700 dark:text-slate-300">
                    {quote ? `${formatMinorUnits(quote.feeMinor)} ${sourceCurrency}` : "0.00"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Settlement speed</span>
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    Instant atomic ledger
                  </span>
                </div>
              </div>

              {/* Missing wallet activation CTA or Convert button */}
              <div className="mt-5 space-y-2.5">
                {(!sourceWallet || !targetWallet) && canWrite && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!sourceWallet && (
                      <button
                        type="button"
                        disabled={activateWalletMutation.isPending}
                        onClick={() => activateWalletMutation.mutate(sourceCurrency)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Activate {sourceCurrency} wallet
                      </button>
                    )}
                    {!targetWallet && targetCurrency !== sourceCurrency && (
                      <button
                        type="button"
                        disabled={activateWalletMutation.isPending}
                        onClick={() => activateWalletMutation.mutate(targetCurrency)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Activate {targetCurrency} wallet
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={
                    !canTransfer ||
                    !sourceWallet ||
                    !targetWallet ||
                    sourceCurrency === targetCurrency ||
                    parsedSourceMinor <= 0 ||
                    insufficientBalance ||
                    convertMutation.isPending
                  }
                  onClick={() => convertMutation.mutate()}
                  className="h-11 w-full rounded-lg bg-slate-900 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                >
                  {convertMutation.isPending
                    ? "Executing conversion…"
                    : insufficientBalance
                      ? `Insufficient ${sourceCurrency} balance`
                      : `Convert ${sourceCurrency} to ${targetCurrency}`}
                </button>

                {insufficientBalance && (
                  <p className="text-center text-xs text-slate-500 dark:text-slate-400">
                    Need funds first?{" "}
                    <Link
                      to={`/wallets/recharge${sourceWallet ? `?walletId=${encodeURIComponent(sourceWallet.id)}` : ""}`}
                      className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Recharge your {sourceCurrency} wallet
                    </Link>
                  </p>
                )}
              </div>
            </section>

            {/* Rate Board */}
            <section className="rounded-xl border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
                    Reference FX rates
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {ratesQuery.data?.mode === "live"
                      ? "Live market quotes from connected FX provider."
                      : "Indicative server reference rates — connect an FX provider key for live interbank quotes."}
                  </p>
                </div>
                <select
                  aria-label="Base currency"
                  value={rateBase}
                  onChange={(e) => setRateBase(e.target.value as SupportedCurrency)}
                  className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(["USD", "GBP", "EUR", "GHS", "NGN"] as SupportedCurrency[]).map((c) => (
                    <option key={c} value={c}>
                      Base: {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Currency</th>
                      <th className="px-4 py-2.5 text-right font-medium">1 {rateBase} =</th>
                      <th className="px-4 py-2.5 text-right font-medium">Wallet status</th>
                      <th className="px-5 py-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ALL_CURRENCIES.filter((c) => c !== rateBase).map((cur) => {
                      const basePerUsd = ratesMap?.[rateBase] ?? 1;
                      const curPerUsd = ratesMap?.[cur] ?? 1;
                      const cross = curPerUsd / basePerUsd;
                      const hasWallet = merchantWallets.some((w) => w.currency === cur);
                      return (
                        <tr key={cur} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-5 py-2">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {cur}
                            </span>
                            <span className="ml-2 text-slate-500 dark:text-slate-400">
                              {CURRENCY_META[cur].name}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {ratesMap ? cross.toFixed(cross >= 100 ? 2 : 4) : "—"}
                          </td>
                          <td className="px-4 py-2 text-right text-[11px] text-slate-500 dark:text-slate-400">
                            {hasWallet ? (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                Active
                              </span>
                            ) : (
                              "Not opened"
                            )}
                          </td>
                          <td className="px-5 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setSourceCurrency(rateBase);
                                setTargetCurrency(cur);
                              }}
                              className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                            >
                              Swap
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Conversion History */}
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                  Recent FX conversions
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Immutable atomic swap history recorded on your double-entry ledger.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fxHistoryQuery.refetch()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Pair</th>
                    <th className="px-4 py-2.5 text-right font-medium">Sold</th>
                    <th className="px-4 py-2.5 text-right font-medium">Fee</th>
                    <th className="px-4 py-2.5 text-right font-medium">Received</th>
                    <th className="px-4 py-2.5 text-right font-medium">Rate</th>
                    <th className="px-5 py-2.5 text-right font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(fxHistoryQuery.data ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                        No currency conversions recorded yet. Execute your first swap above.
                      </td>
                    </tr>
                  ) : (
                    (fxHistoryQuery.data ?? []).map((conv) => (
                      <tr key={conv.id} className="h-11 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {conv.sourceCurrency} → {conv.targetCurrency}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {maskAmount(formatMinorUnits(conv.sourceAmountMinor), balancesHidden)}{" "}
                          {conv.sourceCurrency}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                          {maskAmount(formatMinorUnits(conv.feeMinor), balancesHidden)} {conv.sourceCurrency}
                        </td>
                        <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          +{maskAmount(formatMinorUnits(conv.targetAmountMinor), balancesHidden)}{" "}
                          {conv.targetCurrency}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {Number(conv.rateText).toFixed(4)}
                        </td>
                        <td className="px-5 py-2 text-right text-slate-500 tabular-nums">
                          {new Date(conv.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Global Receiving Accounts (USD / GBP / EUR) */}
      {activeTab === "accounts" && (
        <div className="space-y-6">
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              {ratesQuery.data?.globalAccountPartnerConfigured ? (
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Banking partner connected.
                  </strong>{" "}
                  External ACH, Faster Payments, and SEPA routing details sync directly from your
                  configured BaaS provider.
                </span>
              ) : (
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Internal SmartPay wallets are live; external bank details require a BaaS partner.
                  </strong>{" "}
                  Your USD, GBP, and EUR wallets below work today for invoices, FX swaps, and
                  internal transfers. Connect Bridge, Currencycloud, ClearBank, or Stripe Treasury
                  to issue live ACH routing numbers, UK sort codes, and EU IBANs.
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {GLOBAL_ACCOUNT_TEMPLATES.map((tpl) => {
              const wallet = merchantWallets.find((w) => w.currency === tpl.currency) ?? null;
              return (
                <article
                  key={tpl.currency}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          {tpl.currency} · {CURRENCY_META[tpl.currency].region}
                        </p>
                        <h3 className="mt-1 font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
                          {tpl.railTitle}
                        </h3>
                      </div>
                      <Building2 className="h-5 w-5 shrink-0 text-slate-400" />
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                      <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Available balance
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-50">
                        {wallet
                          ? maskAmount(formatMinorUnits(wallet.availableMinor), balancesHidden)
                          : "—"}{" "}
                        <span className="text-xs font-medium text-slate-400">{tpl.currency}</span>
                      </p>
                    </div>

                    <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-slate-500 dark:text-slate-400">SmartPay Wallet ID</dt>
                        <dd className="flex items-center gap-1.5 font-mono text-slate-900 dark:text-slate-100">
                          {wallet ? (
                            <>
                              <span>{wallet.walletNumber}</span>
                              <button
                                type="button"
                                aria-label={`Copy ${tpl.currency} wallet ID`}
                                onClick={() => void copyValue(tpl.currency, wallet.walletNumber)}
                                className="text-slate-400 hover:text-slate-900 dark:hover:text-white"
                              >
                                {copiedKey === tpl.currency ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </>
                          ) : (
                            <span className="text-slate-400">Not activated</span>
                          )}
                        </dd>
                      </div>

                      {tpl.fields.map((field) => (
                        <div key={field.label} className="flex items-center justify-between gap-2">
                          <dt className="text-slate-500 dark:text-slate-400">{field.label}</dt>
                          <dd className="text-right text-[11px] text-slate-500 dark:text-slate-400">
                            {ratesQuery.data?.globalAccountPartnerConfigured
                              ? "Ready to issue"
                              : "Pending BaaS partner"}
                          </dd>
                        </div>
                      ))}
                    </dl>

                    <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                      {tpl.settlementNote}
                    </p>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                    {wallet ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setSourceCurrency(tpl.currency);
                            setTargetCurrency(tpl.currency === "USD" ? "GHS" : "USD");
                            setTab("fx");
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          Convert
                        </button>
                        <Link
                          to="/invoices"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <ReceiptText className="h-3 w-3" />
                          Invoice
                        </Link>
                        <Link
                          to={`/wallets/recharge?walletId=${encodeURIComponent(wallet.id)}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                        >
                          Fund
                        </Link>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={!canWrite || activateWalletMutation.isPending}
                        onClick={() => activateWalletMutation.mutate(tpl.currency)}
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Activate {tpl.currency} account
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Cross-Border Corridors */}
      {activeTab === "corridors" && (
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
                Supported global rails &amp; corridors
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Live server configuration across bank wires, mobile money, cards, and instant wallet transfers.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              {(["all", "payout", "collection"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setCorridorFilter(f)}
                  className={`h-7 rounded-md px-3 text-xs font-medium capitalize transition ${
                    corridorFilter === f
                      ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-50"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {railsQuery.isPending ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                Loading supported rails…
              </div>
            ) : (
              filteredRails.map((rail) => (
                <div key={rail.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {rail.label}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {rail.description}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {rail.mode === "live" ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Live</span>
                      ) : (
                        "Sandbox"
                      )}{" "}
                      · {rail.supportsPayout ? "Payouts" : ""}
                      {rail.supportsPayout && (rail.supportsCheckout || rail.supportsRecharge)
                        ? " & "
                        : ""}
                      {rail.supportsCheckout || rail.supportsRecharge ? "Collections" : ""}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="py-1.5 pr-4 font-medium">Network / Provider</th>
                          <th className="py-1.5 pr-4 font-medium">Regions</th>
                          <th className="py-1.5 pr-4 text-right font-medium">Fee</th>
                          <th className="py-1.5 text-right font-medium">Typical speed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {rail.subProviders.map((sp) => (
                          <tr key={sp.id}>
                            <td className="py-2 pr-4 font-medium text-slate-800 dark:text-slate-200">
                              {sp.label}
                            </td>
                            <td className="py-2 pr-4 text-slate-500 dark:text-slate-400">
                              {sp.region}
                            </td>
                            <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {(sp.feeBps / 100).toFixed(2)}%
                            </td>
                            <td className="py-2 text-right text-slate-500 dark:text-slate-400">
                              {sp.settlementHint}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* TAB 4: Virtual USD / EUR Cards */}
      {activeTab === "cards" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Card Preview Panel */}
          <section className="space-y-4 lg:col-span-5">
            <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-6 text-white aspect-[1.586/1] flex flex-col justify-between">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold tracking-tight">
                    SmartPay
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">Virtual Business Card · USD</p>
                </div>
                <span className="font-mono text-[11px] uppercase tracking-widest text-emerald-300">
                  {ratesQuery.data?.cardIssuingPartnerConfigured ? "Issuer Ready" : "Preview"}
                </span>
              </div>

              <div>
                <p className="font-mono text-lg tracking-[0.22em] text-slate-200 tabular-nums">
                  •••• •••• •••• ••••
                </p>
                <div className="mt-4 flex items-end justify-between text-xs">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">
                      Cardholder
                    </p>
                    <p className="mt-0.5 font-medium text-white truncate max-w-[180px]">
                      {session.user.displayName}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">
                      Linked USD balance
                    </p>
                    <p className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-300">
                      {usdWallet
                        ? `${maskAmount(formatMinorUnits(usdWallet.availableMinor), balancesHidden)} USD`
                        : "0.00 USD"}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <p className="text-slate-500 dark:text-slate-400">Funding wallet (USD)</p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-50">
                  {usdWallet
                    ? maskAmount(formatMinorUnits(usdWallet.availableMinor), balancesHidden)
                    : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <p className="text-slate-500 dark:text-slate-400">Funding wallet (EUR)</p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-50">
                  {eurWallet
                    ? maskAmount(formatMinorUnits(eurWallet.availableMinor), balancesHidden)
                    : "—"}
                </p>
              </div>
            </div>
          </section>

          {/* Issuing Readiness & Controls */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50">
              Virtual card issuing &amp; spending controls
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {ratesQuery.data?.cardIssuingPartnerConfigured
                ? "Your card issuing provider is configured. Live PAN generation and spending webhooks are enabled."
                : "Virtual USD and EUR cards settle directly from your SmartPay wallets. Connect Stripe Issuing, Marqeta, or Lithic server credentials to issue live card numbers, CVVs, and authorization webhooks."}
            </p>

            <div className="mt-5 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {[
                {
                  icon: Lock,
                  title: "Instant freeze & single-merchant lock",
                  desc: "Protect SaaS subscriptions and ad accounts with one-tap freeze and step-up unfreeze controls.",
                },
                {
                  icon: SlidersHorizontal,
                  title: "Per-transaction & monthly spend caps",
                  desc: "Enforce real-time authorization limits backed directly by your available USD/EUR wallet balance.",
                },
                {
                  icon: ShieldCheck,
                  title: "Verified identity required before issuance",
                  desc: "Complete your live KYC verification in Identity & KYB Vault to satisfy card scheme compliance.",
                },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <div key={feat.title} className="flex items-start gap-3 py-4">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {feat.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {feat.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <Link
                to="/identity"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                Complete live verification
              </Link>
              <Link
                to={
                  usdWallet
                    ? `/wallets/recharge?walletId=${encodeURIComponent(usdWallet.id)}`
                    : "/wallets"
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                Fund USD wallet
              </Link>
              <Link
                to="/developers"
                className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
              >
                Configure issuer keys →
              </Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
