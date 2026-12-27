import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  Hash,
  Landmark,
  Nfc,
  QrCode,
  Smartphone,
  WalletCards,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  portalApi,
  type SupportedPaymentMethod,
  type WalletRechargeRecord,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";

const RAIL_ICONS: Record<SupportedPaymentMethod, typeof CreditCard> = {
  card: CreditCard,
  mobile_money: Smartphone,
  bank_transfer: Landmark,
  digital_wallet: WalletCards,
  ussd: Hash,
  qr: QrCode,
  tap: Nfc,
  smartpay_wallet: WalletCards,
};

const QUICK_AMOUNTS = ["50", "100", "250", "500", "1000"];

export default function RechargeWalletPage() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { wallets, selectedWallet, balancesHidden, refetchWallets } = useWalletBalance();

  const [walletId, setWalletId] = useState(searchParams.get("walletId") ?? "");
  const [amountInput, setAmountInput] = useState("100");
  const [selectedRailId, setSelectedRailId] = useState<SupportedPaymentMethod>("card");
  const [selectedSubId, setSelectedSubId] = useState<string>("");
  const [accountHint, setAccountHint] = useState("");
  const [receipt, setReceipt] = useState<WalletRechargeRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!walletId && selectedWallet) {
      setWalletId(selectedWallet.id);
    }
  }, [walletId, selectedWallet]);

  const railsQuery = useQuery({
    queryKey: ["payment-rails"],
    queryFn: portalApi.getRails,
    staleTime: 60_000,
  });

  const rechargesQuery = useQuery({
    queryKey: ["wallet-recharges"],
    queryFn: portalApi.getWalletRecharges,
  });

  const rechargeRails = useMemo(
    () => (railsQuery.data ?? []).filter((r) => r.supportsRecharge),
    [railsQuery.data]
  );

  const activeRail = useMemo(
    () => rechargeRails.find((r) => r.id === selectedRailId) ?? rechargeRails[0],
    [rechargeRails, selectedRailId]
  );

  useEffect(() => {
    if (activeRail && !activeRail.subProviders.some((s) => s.id === selectedSubId)) {
      setSelectedSubId(activeRail.subProviders[0]?.id ?? "");
    }
  }, [activeRail, selectedSubId]);

  const activeSub = activeRail?.subProviders.find((s) => s.id === selectedSubId) ?? activeRail?.subProviders[0];
  const targetWallet = wallets.find((w) => w.id === walletId) ?? selectedWallet;

  const amountMinor = Math.max(0, Math.round((Number(amountInput) || 0) * 100));
  const estFeeMinor = activeSub ? Math.round((amountMinor * activeSub.feeBps) / 10000) : 0;
  const estNetMinor = Math.max(0, amountMinor - estFeeMinor);

  const rechargeMutation = useMutation({
    mutationFn: () => {
      if (!targetWallet) throw new Error("Choose a wallet to recharge.");
      if (!activeRail || !activeSub) throw new Error("Choose a payment rail and provider.");
      if (amountMinor <= 0) throw new Error("Enter a valid positive recharge amount.");
      const idempotencyKey = `rch_${crypto.randomUUID()}`;
      return portalApi.rechargeWallet(
        targetWallet.id,
        {
          amountMinor,
          paymentMethod: activeRail.id,
          subProvider: activeSub.id,
          accountHint: accountHint.trim() || undefined,
        },
        idempotencyKey
      );
    },
    onSuccess: async (data) => {
      setReceipt(data.recharge);
      setErrorMsg(null);
      setAccountHint("");
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-recharges"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Recharge failed.");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setReceipt(null);
    rechargeMutation.mutate();
  }

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Treasury & Ledger"
        title="Recharge wallet"
        description="Fund any SmartPay merchant or customer wallet using Cards, Mobile Money, Bank Transfer, Digital Wallets, USSD, QR, or Tap to Pay."
      />

      {receipt && (
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-[6px] border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
          <div className="flex items-start gap-3">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#059669]" />
            <div className="text-[12px]">
              <p className="font-semibold text-[#0B1220] dark:text-slate-100">
                Recharge {receipt.status} · {formatMinorUnits(receipt.netCreditedMinor)} {receipt.currency} credited
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                Ref: {receipt.externalReference ?? receipt.id} · Journal: {receipt.journalId ?? "pending"} · Mode: {receipt.mode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReceipt(null)}
            className="text-xs font-medium text-slate-600 underline dark:text-slate-300"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="notice notice-error" role="alert">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Wallet, Amount & Rail Families */}
        <div className="space-y-5 lg:col-span-8">
          <div className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
              1. Destination wallet &amp; amount
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Wallet
                <select
                  value={walletId}
                  onChange={(e) => setWalletId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
                >
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.currency} · {w.label} ({w.walletNumber})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Amount ({targetWallet?.currency ?? "USD"})
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountInput(preset)}
                  className={`rounded-[4px] border px-3 py-1 font-mono text-[11px] font-semibold transition ${
                    amountInput === preset
                      ? "border-[#059669] bg-emerald-50 text-[#059669] dark:bg-emerald-950/40 dark:text-emerald-400"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                  }`}
                >
                  +{targetWallet?.currency ?? "USD"} {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
              2. Select payment rail
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {rechargeRails.map((rail) => {
                const Icon = RAIL_ICONS[rail.id] ?? CreditCard;
                const active = activeRail?.id === rail.id;
                return (
                  <button
                    key={rail.id}
                    type="button"
                    onClick={() => setSelectedRailId(rail.id)}
                    className={`flex flex-col items-start rounded-[5px] border p-3 text-left transition ${
                      active
                        ? "border-[#059669] bg-emerald-50/50 dark:bg-emerald-950/20"
                        : "border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon size={16} className={active ? "text-[#059669]" : "text-slate-500"} />
                      <span
                        className={`rounded-[3px] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
                          rail.mode === "live"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {rail.mode}
                      </span>
                    </div>
                    <p className="mt-2 text-[12px] font-semibold text-[#0B1220] dark:text-slate-100">
                      {rail.shortLabel}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {rail.subProviders.length} provider{rail.subProviders.length === 1 ? "" : "s"}
                    </p>
                  </button>
                );
              })}
            </div>

            {activeRail && (
              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                <p className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                  3. Choose {activeRail.shortLabel} provider
                </p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {activeRail.subProviders.map((sub) => {
                    const selected = activeSub?.id === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setSelectedSubId(sub.id)}
                        className={`flex items-center justify-between rounded-[5px] border px-3 py-2.5 text-left transition ${
                          selected
                            ? "border-[#059669] bg-emerald-50/40 dark:bg-emerald-950/20"
                            : "border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50"
                        }`}
                      >
                        <div>
                          <p className="text-[12px] font-semibold text-[#0B1220] dark:text-slate-100">
                            {sub.label}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {sub.settlementHint}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] font-medium text-slate-500">
                          {(sub.feeBps / 100).toFixed(2)}%
                        </span>
                      </button>
                    );
                  })}
                </div>

                <label className="mt-4 block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                  Funding reference / account hint (optional)
                  <input
                    value={accountHint}
                    onChange={(e) => setAccountHint(e.target.value)}
                    placeholder={
                      activeRail.id === "mobile_money"
                        ? "e.g. +233 24 000 0000"
                        : activeRail.id === "card"
                          ? "e.g. Visa ending 4242"
                          : "e.g. Bank reference or wallet ID"
                    }
                    className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Right: Summary Panel */}
        <aside className="lg:col-span-4">
          <div className="sticky top-6 rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
              Recharge summary
            </h2>
            <dl className="mt-4 space-y-2.5 text-[12px]">
              <div className="flex justify-between">
                <dt className="text-slate-500">Destination</dt>
                <dd className="font-medium text-[#0B1220] dark:text-slate-100">
                  {targetWallet?.label ?? "—"} ({targetWallet?.currency ?? "USD"})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Rail / Provider</dt>
                <dd className="text-right font-medium text-[#0B1220] dark:text-slate-100">
                  {activeRail?.shortLabel ?? "—"} · {activeSub?.label ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Mode</dt>
                <dd className="font-mono text-[11px] uppercase text-slate-600 dark:text-slate-300">
                  {activeRail?.mode ?? "sandbox"}
                </dd>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <dt className="text-slate-500">Gross amount</dt>
                <dd className="font-mono tabular-nums text-[#0B1220] dark:text-slate-100">
                  {formatMinorUnits(String(amountMinor))} {targetWallet?.currency ?? "USD"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">
                  Rail fee ({activeSub ? (activeSub.feeBps / 100).toFixed(2) : "0.00"}%)
                </dt>
                <dd className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  -{formatMinorUnits(String(estFeeMinor))}
                </dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2.5 text-[13px] font-bold dark:border-slate-700">
                <dt className="text-[#0B1220] dark:text-white">Net credited</dt>
                <dd className="font-mono tabular-nums text-[#059669] dark:text-emerald-400">
                  {formatMinorUnits(String(estNetMinor))} {targetWallet?.currency ?? "USD"}
                </dd>
              </div>
            </dl>

            <button
              type="submit"
              disabled={rechargeMutation.isPending || !targetWallet}
              className="mt-5 h-10 w-full rounded-[5px] bg-[#059669] text-[13px] font-semibold text-white transition hover:bg-[#047857] disabled:opacity-60"
            >
              {rechargeMutation.isPending ? "Processing recharge…" : "Confirm recharge"}
            </button>
            <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Protected by idempotency keys, fraud rule evaluation, and atomic PostgreSQL row locks.
            </p>
          </div>
        </aside>
      </form>

      {/* Recharge History */}
      <section className="rounded-[6px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
            Recent wallet recharges
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-slate-200 bg-[#F7F8FA] text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
              <tr>
                <th className="px-5 py-2.5">Rail &amp; Provider</th>
                <th className="px-4 py-2.5">Reference</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-5 py-2.5 text-right">Net Credited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(rechargesQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No recharges yet. Submit your first top-up above.
                  </td>
                </tr>
              ) : (
                (rechargesQuery.data ?? []).map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium capitalize text-[#0B1220] dark:text-slate-100">
                        {r.paymentMethod.replaceAll("_", " ")} · {r.subProvider.replaceAll("_", " ")}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {new Date(r.createdAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {r.externalReference ?? r.id}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] uppercase text-slate-500">
                      {r.mode}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-700 dark:text-slate-300">
                      {r.status}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums text-[#059669] dark:text-emerald-400">
                      +{maskAmount(formatMinorUnits(r.netCreditedMinor), balancesHidden)} {r.currency}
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
