import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Plus,
  PlusCircle,
  ShieldCheck,
  Unlock,
  Wallet,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError, portalApi, type SupportedCurrency, type WalletRecord } from "../../api";
import { StepUpModal } from "../../components/security/StepUpModal";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";
import { securityPortalApi } from "../../security-api";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];

export default function WalletsPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const {
    wallets,
    merchantWallets,
    customerWallets,
    balancesHidden,
    toggleBalancesHidden,
    setSelectedWalletId,
    refetchWallets,
  } = useWalletBalance();

  const [ownerTab, setOwnerTab] = useState<"merchant" | "customer">("merchant");
  const [ledgerWalletFilter, setLedgerWalletFilter] = useState<string>("");
  const [copiedNumber, setCopiedNumber] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Create wallet form
  const [showCreate, setShowCreate] = useState(false);
  const [newOwnerType, setNewOwnerType] = useState<"merchant" | "customer">("merchant");
  const [newCustomerId, setNewCustomerId] = useState("");
  const [newCurrency, setNewCurrency] = useState<SupportedCurrency>("EUR");
  const [newLabel, setNewLabel] = useState("");

  // Reserve hold modal state
  const [holdWallet, setHoldWallet] = useState<WalletRecord | null>(null);
  const [holdAmount, setHoldAmount] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [pendingUnfreeze, setPendingUnfreeze] = useState<WalletRecord | null>(null);

  const securityOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaEnabled = securityOverviewQuery.data?.mfaEnabled ?? true;

  const customersQuery = useQuery({
    queryKey: ["customers"],
    queryFn: portalApi.getCustomers,
    enabled: session.scopes.includes("payments:read"),
  });

  const ledgerQuery = useQuery({
    queryKey: ["wallet-ledger", ledgerWalletFilter],
    queryFn: () => portalApi.getWalletLedger(ledgerWalletFilter || undefined),
    enabled: session.scopes.includes("payments:read"),
  });

  const holdsQuery = useQuery({
    queryKey: ["wallet-holds"],
    queryFn: portalApi.getWalletHolds,
    enabled: session.scopes.includes("payments:read"),
  });

  const createMutation = useMutation({
    mutationFn: portalApi.createWallet,
    onSuccess: async (wallet) => {
      setFeedback({
        kind: "success",
        text: `Wallet ${wallet.walletNumber} (${wallet.currency}) is ready.`,
      });
      setShowCreate(false);
      setNewLabel("");
      setNewCustomerId("");
      await refetchWallets();
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not create wallet.",
      });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status, stepUpToken }: { id: string; status: "active" | "frozen"; stepUpToken?: string }) =>
      portalApi.updateWalletStatus(id, status, stepUpToken),
    onSuccess: async (wallet) => {
      setPendingUnfreeze(null);
      setFeedback({
        kind: "success",
        text: `Wallet ${wallet.walletNumber} marked ${wallet.status}.`,
      });
      await refetchWallets();
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required" && variables.status === "active") {
        const target = wallets.find((w) => w.id === variables.id) ?? null;
        if (target) {
          setPendingUnfreeze(target);
          return;
        }
      }
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update wallet status.",
      });
    },
  });

  const holdMutation = useMutation({
    mutationFn: ({ id, amountMinor, reason }: { id: string; amountMinor: number; reason: string }) =>
      portalApi.createWalletHold(id, { amountMinor, reason }),
    onSuccess: async () => {
      setFeedback({ kind: "success", text: "Reserve hold placed and recorded in ledger." });
      setHoldWallet(null);
      setHoldAmount("");
      setHoldReason("");
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-holds"] });
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not place hold.",
      });
    },
  });

  const displayedWallets = ownerTab === "merchant" ? merchantWallets : customerWallets;
  const canWrite = session.scopes.includes("payments:write");
  const canFreeze = session.scopes.includes("policies:write");
  const canHold = session.scopes.includes("transfers:write");

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (newOwnerType === "customer" && !newCustomerId) {
      setFeedback({ kind: "error", text: "Select a customer to attach the wallet." });
      return;
    }
    createMutation.mutate({
      ownerType: newOwnerType,
      customerId: newOwnerType === "customer" ? newCustomerId : null,
      currency: newCurrency,
      label: newLabel.trim() || undefined,
    });
  }

  function handlePlaceHold(e: FormEvent) {
    e.preventDefault();
    if (!holdWallet) return;
    const minor = Math.round(Number(holdAmount) * 100);
    if (!Number.isFinite(minor) || minor <= 0) {
      setFeedback({ kind: "error", text: "Enter a valid positive hold amount." });
      return;
    }
    holdMutation.mutate({
      id: holdWallet.id,
      amountMinor: minor,
      reason: holdReason.trim() || "Compliance reserve hold",
    });
  }

  async function copyNumber(walletNumber: string) {
    try {
      await navigator.clipboard.writeText(walletNumber);
      setCopiedNumber(walletNumber);
      window.setTimeout(() => setCopiedNumber(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  }

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Treasury & Ledger"
        title="Multi-currency wallets"
        description="Atomic PostgreSQL ledger wallets for your business and customers. Every credit, debit, FX swap, and hold uses row-level locking and exact integer minor units."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleBalancesHidden}
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-[#0B1220] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {balancesHidden ? <Eye size={14} /> : <EyeOff size={14} />}
              {balancesHidden ? "Show balances" : "Hide balances"}
            </button>
            <Link
              to="/wallets/recharge"
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-[#059669] px-3 text-[12px] font-semibold text-white transition hover:bg-[#047857]"
            >
              <PlusCircle size={14} />
              Recharge
            </Link>
            <Link
              to="/international"
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-3 text-[12px] font-semibold text-[#0B1220] transition hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <ArrowLeftRight size={14} />
              Convert FX
            </Link>
            <Link
              to="/wallets/transfers"
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-3 text-[12px] font-semibold text-[#0B1220] transition hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              Transfer Hub
            </Link>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-3 text-[12px] font-semibold text-[#0B1220] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <Plus size={14} />
                New wallet
              </button>
            )}
          </div>
        }
      />

      {feedback && (
        <div
          className={`notice ${feedback.kind === "success" ? "notice-info" : "notice-error"}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            className="ml-auto text-xs underline"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
                Activate a new currency wallet
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                Creates an isolated ledger account with a unique SPW wallet number.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Owner type
              <select
                value={newOwnerType}
                onChange={(e) => setNewOwnerType(e.target.value as "merchant" | "customer")}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="merchant">Merchant treasury</option>
                <option value="customer">Customer wallet</option>
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Currency
              <select
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value as SupportedCurrency)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            {newOwnerType === "customer" ? (
              <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Customer
                <select
                  value={newCustomerId}
                  onChange={(e) => setNewCustomerId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Select customer…</option>
                  {(customersQuery.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.email})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Label (optional)
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Payroll Reserve"
                  className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            )}
            <div className="flex items-end">
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="h-9 w-full rounded-[5px] bg-[#059669] px-4 text-[12px] font-semibold text-white transition hover:bg-[#047857] disabled:opacity-60"
              >
                {createMutation.isPending ? "Activating…" : "Activate wallet"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Owner Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setOwnerTab("merchant")}
          className={`border-b-2 pb-2.5 text-[13px] font-semibold transition ${
            ownerTab === "merchant"
              ? "border-[#059669] text-[#0B1220] dark:text-white"
              : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
          }`}
        >
          Merchant Wallets ({merchantWallets.length})
        </button>
        <button
          type="button"
          onClick={() => setOwnerTab("customer")}
          className={`border-b-2 pb-2.5 text-[13px] font-semibold transition ${
            ownerTab === "customer"
              ? "border-[#059669] text-[#0B1220] dark:text-white"
              : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
          }`}
        >
          Customer Wallets ({customerWallets.length})
        </button>
      </div>

      {/* Wallet Grid */}
      {displayedWallets.length === 0 ? (
        <div className="rounded-[6px] border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <Wallet size={22} className="mx-auto text-slate-400" />
          <p className="mt-3 text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
            No {ownerTab} wallets yet
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400">
            Activate a multi-currency wallet to hold funds, accept wallet checkout, and execute instant internal transfers.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {displayedWallets.map((w) => (
            <div
              key={w.id}
              className="flex flex-col justify-between rounded-[6px] border border-slate-200 bg-white p-5 transition hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[12px] font-bold tracking-wider text-[#0B1220] dark:text-slate-100">
                        {w.currency}
                      </span>
                      {w.isPrimary && (
                        <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400">
                          Primary
                        </span>
                      )}
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          w.status === "active"
                            ? "border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300"
                            : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                        }`}
                      >
                        {w.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] font-medium text-slate-700 dark:text-slate-300">
                      {w.label}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyNumber(w.walletNumber)}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 px-2 py-1 font-mono text-[10px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    title="Copy wallet number"
                  >
                    {copiedNumber === w.walletNumber ? <Check size={11} /> : <Copy size={11} />}
                    {w.walletNumber}
                  </button>
                </div>

                <div className="mt-5">
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Available balance
                  </p>
                  <p className="mt-1 font-mono text-[24px] font-bold tracking-tight tabular-nums text-[#0B1220] dark:text-white">
                    {maskAmount(formatMinorUnits(w.availableMinor), balancesHidden)}{" "}
                    <span className="text-[13px] font-medium text-slate-400">{w.currency}</span>
                  </p>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Pending</p>
                    <p className="font-mono text-[12px] font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                      {maskAmount(formatMinorUnits(w.pendingMinor), balancesHidden)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400">Reserved hold</p>
                    <p className="font-mono text-[12px] font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                      {maskAmount(formatMinorUnits(w.reservedMinor), balancesHidden)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                {w.ownerType === "merchant" && (
                  <button
                    type="button"
                    onClick={() => setSelectedWalletId(w.id)}
                    className="rounded-[4px] border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Pin to header
                  </button>
                )}
                <Link
                  to={`/wallets/recharge?walletId=${encodeURIComponent(w.id)}`}
                  className="rounded-[4px] border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-[#059669] hover:bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-400"
                >
                  Recharge
                </Link>
                {w.ownerType === "merchant" && (
                  <Link
                    to={`/international?tab=fx&from=${encodeURIComponent(w.currency)}`}
                    className="rounded-[4px] border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Swap
                  </Link>
                )}
                {w.ownerType === "merchant" && (w.currency === "USD" || w.currency === "GBP" || w.currency === "EUR") && (
                  <Link
                    to="/global-accounts"
                    className="rounded-[4px] border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Account details
                  </Link>
                )}
                {canHold && (
                  <button
                    type="button"
                    onClick={() => setHoldWallet(w)}
                    className="rounded-[4px] border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Hold
                  </button>
                )}
                {canFreeze && (
                  <button
                    type="button"
                    onClick={() =>
                      statusMutation.mutate({
                        id: w.id,
                        status: w.status === "active" ? "frozen" : "active",
                      })
                    }
                    className="ml-auto inline-flex items-center gap-1 rounded-[4px] border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {w.status === "active" ? <Lock size={11} /> : <Unlock size={11} />}
                    {w.status === "active" ? "Freeze" : "Unfreeze"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Reserve Hold Inline Drawer */}
      {holdWallet && (
        <form
          onSubmit={handlePlaceHold}
          className="rounded-[6px] border border-amber-300 bg-amber-50/40 p-5 dark:border-amber-900/60 dark:bg-amber-950/20"
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
              Place reserve hold on {holdWallet.walletNumber} ({holdWallet.currency})
            </h3>
            <button
              type="button"
              onClick={() => setHoldWallet(null)}
              className="text-xs text-slate-500 underline"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={holdAmount}
              onChange={(e) => setHoldAmount(e.target.value)}
              placeholder={`Amount (${holdWallet.currency})`}
              className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              required
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder="Reason (e.g. Rolling dispute reserve)"
              className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={holdMutation.isPending}
              className="h-9 rounded-[5px] bg-[#0B1220] px-4 text-[12px] font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-[#0B1220]"
            >
              {holdMutation.isPending ? "Placing hold…" : "Confirm reserve hold"}
            </button>
          </div>
        </form>
      )}

      {/* Honest real-money settlement note */}
      <div className="flex items-start gap-2.5 rounded-[6px] border border-slate-200 bg-[#F7F8FA] px-4 py-3 text-[12px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#059669]" />
        <p>
          <strong>Ledger integrity:</strong> Balances are stored in PostgreSQL using exact integer minor units (`BIGINT`), row-level `FOR UPDATE` locks, and append-only journal records. External card/bank/MoMo settlement operates in <strong>sandbox</strong> mode until live licensed processor credentials are configured server-side; internal <strong>SmartPay Wallet</strong> transfers run live on the atomic ledger.
        </p>
      </div>

      {/* Immutable Wallet Ledger Statement */}
      <section className="rounded-[6px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
              Wallet ledger statement
            </h2>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              Append-only double-entry movements across all wallets.
            </p>
          </div>
          <select
            value={ledgerWalletFilter}
            onChange={(e) => setLedgerWalletFilter(e.target.value)}
            aria-label="Filter ledger by wallet"
            className="h-8 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[12px] dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">All wallets ({wallets.length})</option>
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.walletNumber} · {w.currency} ({w.label})
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-slate-200 bg-[#F7F8FA] text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5">Entry</th>
                <th className="px-4 py-2.5">Counterparty / Rail</th>
                <th className="px-4 py-2.5">Reference</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-5 py-2.5 text-right">Balance After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {(ledgerQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No ledger entries recorded yet. Recharge a wallet to post your first journal entry.
                  </td>
                </tr>
              ) : (
                (ledgerQuery.data ?? []).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <p className="font-medium capitalize text-[#0B1220] dark:text-slate-100">
                        {entry.entryType.replaceAll("_", " ")}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-slate-700 dark:text-slate-300">{entry.counterparty}</p>
                      <p className="text-[11px] text-slate-400">
                        {entry.rail ? entry.rail.replaceAll("_", " ") : "ledger"}
                        {entry.subProvider ? ` · ${entry.subProvider}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {entry.reference}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                        entry.direction === "credit"
                          ? "text-[#059669] dark:text-emerald-400"
                          : "text-[#0B1220] dark:text-slate-200"
                      }`}
                    >
                      {entry.direction === "credit" ? "+" : "-"}
                      {maskAmount(formatMinorUnits(entry.amountMinor), balancesHidden)} {entry.currency}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {maskAmount(formatMinorUnits(entry.balanceAfterMinor), balancesHidden)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {(holdsQuery.data ?? []).length > 0 && (
        <section className="rounded-[6px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
              Active reserve holds
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(holdsQuery.data ?? []).map((h) => (
              <div key={h.id} className="flex items-center justify-between px-5 py-3 text-[12px]">
                <div>
                  <p className="font-medium text-[#0B1220] dark:text-slate-100">{h.reason}</p>
                  <p className="font-mono text-[11px] text-slate-400">{h.id} · {h.status}</p>
                </div>
                <span className="font-mono font-semibold tabular-nums text-[#0B1220] dark:text-slate-100">
                  {maskAmount(formatMinorUnits(h.amountMinor), balancesHidden)} {h.currency}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      <StepUpModal
        open={Boolean(pendingUnfreeze)}
        actionType="wallet_unfreeze"
        actionLabel={
          pendingUnfreeze
            ? `Unfreeze wallet ${pendingUnfreeze.walletNumber} (${pendingUnfreeze.currency})`
            : "Unfreeze wallet"
        }
        targetId={pendingUnfreeze?.id ?? null}
        mfaEnabled={mfaEnabled}
        onClose={() => setPendingUnfreeze(null)}
        onVerified={(proofToken) => {
          const target = pendingUnfreeze;
          setPendingUnfreeze(null);
          if (!target) return;
          statusMutation.mutate({ id: target.id, status: "active", stepUpToken: proofToken });
        }}
      />
    </div>
  );
}
