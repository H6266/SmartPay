import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  Copy,
  Layers,
  Plus,
  QrCode,
  Send,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, portalApi, type WalletFxQuote } from "../../api";
import { StepUpModal } from "../../components/security/StepUpModal";
import { PageHeader } from "../../components/ui/PageHeader";
import { maskAmount } from "../../components/wallet/HeaderBalanceWidget";
import { useWalletBalance } from "../../components/wallet/WalletBalanceContext";
import { formatMinorUnits } from "../../format";
import { securityPortalApi } from "../../security-api";

type HubTab = "internal" | "payout" | "fx" | "bulk" | "requests";

const BANK_PROVIDERS = [
  { id: "instant_bank", label: "Instant Local Bank Transfer" },
  { id: "ach", label: "ACH (US)" },
  { id: "sepa", label: "SEPA (EUR)" },
  { id: "swift_wire", label: "SWIFT / Wire" },
];

const MOMO_PROVIDERS = [
  { id: "mtn_momo", label: "MTN MoMo" },
  { id: "telecel_cash", label: "Telecel Cash" },
  { id: "airteltigo_money", label: "AirtelTigo Money" },
  { id: "mpesa", label: "M-Pesa" },
  { id: "orange_money", label: "Orange Money" },
];

interface BulkRow {
  recipient: string;
  accountNumber: string;
  destinationRail: "smartpay_wallet" | "bank_transfer" | "mobile_money";
  subProvider: string;
  amount: string;
  memo: string;
}

/** Deterministic Swiss monochrome SVG QR-like matrix for payment request tokens */
function RequestQrMatrix({ value }: { value: string }) {
  const size = 15;
  const cells: Array<{ x: number; y: number }> = [];
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const isFinder = (x: number, y: number) =>
    (x < 4 && y < 4) || (x >= size - 4 && y < 4) || (x < 4 && y >= size - 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFinder(x, y)) {
        const edge =
          (x === 0 || x === 3 || y === 0 || y === 3) && x < 4 && y < 4 ||
          (x === size - 4 || x === size - 1 || y === 0 || y === 3) && x >= size - 4 && y < 4 ||
          (x === 0 || x === 3 || y === size - 4 || y === size - 1) && x < 4 && y >= size - 4;
        const center =
          (x >= 1 && x <= 2 && y >= 1 && y <= 2) ||
          (x >= size - 3 && x <= size - 2 && y >= 1 && y <= 2) ||
          (x >= 1 && x <= 2 && y >= size - 3 && y <= size - 2);
        if (edge || center) cells.push({ x, y });
      } else {
        const seed = (hash ^ Math.imul(x + 11, 73856093) ^ Math.imul(y + 17, 19349663)) >>> 0;
        if (seed % 3 !== 0) cells.push({ x, y });
      }
    }
  }
  return (
    <svg
      width={108}
      height={108}
      viewBox={`0 0 ${size} ${size}`}
      className="rounded-[4px] border border-slate-200 bg-white p-1.5"
      aria-label={`QR code for ${value}`}
    >
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width={1} height={1} fill="#0B1220" />
      ))}
    </svg>
  );
}

export default function TransferHubPage() {
  const queryClient = useQueryClient();
  const { wallets, selectedWallet, balancesHidden, refetchWallets } = useWalletBalance();

  const [tab, setTab] = useState<HubTab>("internal");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [pendingStepUp, setPendingStepUp] = useState<{
    actionType: "wallet_transfer" | "wallet_payout" | "wallet_bulk_transfer" | "wallet_request_pay";
    actionLabel: string;
    targetId?: string | null;
    payRequestPayload?: { id: string; payerWalletId: string };
  } | null>(null);

  const securityOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaEnabled = securityOverviewQuery.data?.mfaEnabled ?? true;

  // Internal wallet-to-wallet state
  const [intSourceId, setIntSourceId] = useState("");
  const [intDest, setIntDest] = useState("");
  const [intAmount, setIntAmount] = useState("");
  const [intMemo, setIntMemo] = useState("");

  // External payout state
  const [paySourceId, setPaySourceId] = useState("");
  const [payBeneficiaryId, setPayBeneficiaryId] = useState("");
  const [payRail, setPayRail] = useState<"bank_transfer" | "mobile_money">("bank_transfer");
  const [payProvider, setPayProvider] = useState("instant_bank");
  const [payLabel, setPayLabel] = useState("");
  const [payAccount, setPayAccount] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [paySchedule, setPaySchedule] = useState<"instant" | "scheduled" | "recurring">("instant");
  const [payDate, setPayDate] = useState("");
  const [payRecurrence, setPayRecurrence] = useState<"daily" | "weekly" | "biweekly" | "monthly">("monthly");
  const [payMemo, setPayMemo] = useState("");

  // FX state
  const [fxSourceId, setFxSourceId] = useState("");
  const [fxTargetId, setFxTargetId] = useState("");
  const [fxAmount, setFxAmount] = useState("100");
  const [fxQuote, setFxQuote] = useState<WalletFxQuote | null>(null);

  // Bulk state
  const [bulkSourceId, setBulkSourceId] = useState("");
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([
    { recipient: "", accountNumber: "", destinationRail: "mobile_money", subProvider: "mtn_momo", amount: "", memo: "" },
  ]);

  // Request money state
  const [reqWalletId, setReqWalletId] = useState("");
  const [reqTitle, setReqTitle] = useState("");
  const [reqDesc, setReqDesc] = useState("");
  const [reqAmount, setReqAmount] = useState("");

  useEffect(() => {
    if (selectedWallet) {
      if (!intSourceId) setIntSourceId(selectedWallet.id);
      if (!paySourceId) setPaySourceId(selectedWallet.id);
      if (!fxSourceId) setFxSourceId(selectedWallet.id);
      if (!bulkSourceId) setBulkSourceId(selectedWallet.id);
      if (!reqWalletId) setReqWalletId(selectedWallet.id);
    }
  }, [selectedWallet, intSourceId, paySourceId, fxSourceId, bulkSourceId, reqWalletId]);

  useEffect(() => {
    if (!fxTargetId && wallets.length > 1 && fxSourceId) {
      const other = wallets.find((w) => w.id !== fxSourceId);
      if (other) setFxTargetId(other.id);
    }
  }, [wallets, fxSourceId, fxTargetId]);

  const transfersQuery = useQuery({
    queryKey: ["wallet-transfers"],
    queryFn: portalApi.getWalletTransfers,
  });
  const beneficiariesQuery = useQuery({
    queryKey: ["wallet-beneficiaries"],
    queryFn: portalApi.getWalletBeneficiaries,
  });
  const requestsQuery = useQuery({
    queryKey: ["wallet-requests"],
    queryFn: portalApi.getWalletRequests,
  });

  const fxSource = wallets.find((w) => w.id === fxSourceId);
  const fxTarget = wallets.find((w) => w.id === fxTargetId);

  const fxQuoteMutation = useMutation({
    mutationFn: () => {
      if (!fxSource || !fxTarget) throw new Error("Select source and target wallets.");
      const minor = Math.round((Number(fxAmount) || 0) * 100);
      if (minor <= 0) throw new Error("Enter a valid positive amount.");
      return portalApi.quoteWalletFx({
        sourceCurrency: fxSource.currency,
        targetCurrency: fxTarget.currency,
        sourceAmountMinor: minor,
      });
    },
    onSuccess: (q) => setFxQuote(q),
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "FX quote failed." }),
  });

  const internalMutation = useMutation({
    mutationFn: (stepUpToken?: string) => {
      const minor = Math.round((Number(intAmount) || 0) * 100);
      if (!intSourceId || !intDest.trim() || minor <= 0) {
        throw new Error("Choose a source wallet, destination wallet number, and positive amount.");
      }
      return portalApi.transferWalletInternal(
        {
          sourceWalletId: intSourceId,
          destinationWallet: intDest.trim(),
          amountMinor: minor,
          memo: intMemo.trim() || undefined,
        },
        `int_${crypto.randomUUID()}`,
        stepUpToken
      );
    },
    onSuccess: async (res) => {
      setPendingStepUp(null);
      setFeedback({ kind: "success", text: `Instant transfer ${res.transfer.id} completed.` });
      setIntAmount("");
      setIntMemo("");
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-transfers"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "wallet_transfer",
          actionLabel: `Authorize internal transfer to ${intDest.trim() || "recipient"}`,
        });
        return;
      }
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Transfer failed." });
    },
  });

  const payoutMutation = useMutation({
    mutationFn: (stepUpToken?: string) => {
      const minor = Math.round((Number(payAmount) || 0) * 100);
      if (!paySourceId || !payLabel.trim() || !payAccount.trim() || minor <= 0) {
        throw new Error("Complete recipient name, account/phone number, and amount.");
      }
      return portalApi.payoutFromWallet(
        {
          sourceWalletId: paySourceId,
          destinationRail: payRail,
          subProvider: payProvider,
          destinationLabel: payLabel.trim(),
          accountNumber: payAccount.trim(),
          beneficiaryId: payBeneficiaryId || null,
          amountMinor: minor,
          scheduleKind: paySchedule,
          scheduledFor: paySchedule !== "instant" && payDate ? new Date(payDate).toISOString() : null,
          recurrenceRule: paySchedule === "recurring" ? payRecurrence : null,
          memo: payMemo.trim() || undefined,
        },
        `pay_${crypto.randomUUID()}`,
        stepUpToken
      );
    },
    onSuccess: async (res) => {
      setPendingStepUp(null);
      const msg = res.approvalRequestId
        ? `Payout queued for dual-control approval (${res.approvalRequestId}).`
        : `Payout ${res.transfer.id} ${res.transfer.status}.`;
      setFeedback({ kind: "success", text: msg });
      setPayAmount("");
      setPayMemo("");
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-transfers"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "wallet_payout",
          actionLabel: `Authorize payout to ${payLabel.trim() || "recipient"}`,
          targetId: payBeneficiaryId || null,
        });
        return;
      }
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Payout failed." });
    },
  });

  const fxConvertMutation = useMutation({
    mutationFn: () => {
      const minor = Math.round((Number(fxAmount) || 0) * 100);
      if (!fxSourceId || !fxTargetId || minor <= 0) throw new Error("Choose both wallets and amount.");
      return portalApi.convertWalletFx(
        {
          sourceWalletId: fxSourceId,
          targetWalletId: fxTargetId,
          sourceAmountMinor: minor,
        },
        `fx_${crypto.randomUUID()}`
      );
    },
    onSuccess: async (res) => {
      setFeedback({
        kind: "success",
        text: `Converted ${formatMinorUnits(res.conversion.sourceAmountMinor)} ${res.conversion.sourceCurrency} → ${formatMinorUnits(res.conversion.targetAmountMinor)} ${res.conversion.targetCurrency}.`,
      });
      setFxQuote(null);
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-transfers"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "FX conversion failed." }),
  });

  const bulkMutation = useMutation({
    mutationFn: (stepUpToken?: string) => {
      const items = bulkRows
        .filter((r) => r.recipient.trim() && r.accountNumber.trim() && Number(r.amount) > 0)
        .map((r) => ({
          recipient: r.recipient.trim(),
          accountNumber: r.accountNumber.trim(),
          destinationRail: r.destinationRail,
          subProvider: r.subProvider,
          amountMinor: Math.round(Number(r.amount) * 100),
          memo: r.memo.trim() || undefined,
        }));
      if (items.length === 0) throw new Error("Add at least one valid payout row.");
      return portalApi.bulkTransferFromWallet({ sourceWalletId: bulkSourceId, items }, stepUpToken);
    },
    onSuccess: async (res) => {
      setPendingStepUp(null);
      const ok = res.results.filter((r) => r.status !== "failed").length;
      setFeedback({
        kind: "success",
        text: `Bulk batch ${res.bulkBatchId}: ${ok}/${res.results.length} transfers processed.`,
      });
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-transfers"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-ledger"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "wallet_bulk_transfer",
          actionLabel: `Authorize bulk batch payout (${bulkRows.length} rows)`,
        });
        return;
      }
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Bulk transfer failed." });
    },
  });

  const createReqMutation = useMutation({
    mutationFn: () => {
      const minor = Math.round((Number(reqAmount) || 0) * 100);
      if (!reqWalletId || !reqTitle.trim() || minor <= 0) {
        throw new Error("Choose a wallet, title, and valid amount.");
      }
      return portalApi.createWalletRequest({
        recipientWalletId: reqWalletId,
        title: reqTitle.trim(),
        description: reqDesc.trim() || undefined,
        amountMinor: minor,
      });
    },
    onSuccess: async (req) => {
      setFeedback({ kind: "success", text: `Payment request ${req.token} created with QR code.` });
      setReqTitle("");
      setReqDesc("");
      setReqAmount("");
      await queryClient.invalidateQueries({ queryKey: ["wallet-requests"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not create request." }),
  });

  const payReqMutation = useMutation({
    mutationFn: ({ id, payerWalletId, stepUpToken }: { id: string; payerWalletId: string; stepUpToken?: string }) =>
      portalApi.payWalletRequest(id, payerWalletId, stepUpToken),
    onSuccess: async () => {
      setPendingStepUp(null);
      setFeedback({ kind: "success", text: "Payment request settled instantly via internal wallet ledger." });
      await refetchWallets();
      await queryClient.invalidateQueries({ queryKey: ["wallet-requests"] });
      await queryClient.invalidateQueries({ queryKey: ["wallet-transfers"] });
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "wallet_request_pay",
          actionLabel: "Authorize payment request settlement",
          payRequestPayload: { id: variables.id, payerWalletId: variables.payerWalletId },
        });
        return;
      }
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not pay request." });
    },
  });

  const bulkTotal = useMemo(
    () => bulkRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
    [bulkRows]
  );

  function selectBeneficiary(id: string) {
    setPayBeneficiaryId(id);
    const b = (beneficiariesQuery.data ?? []).find((x) => x.id === id);
    if (!b) return;
    setPayLabel(b.label);
    setPayAccount(b.accountNumber);
    if (b.beneficiaryType === "bank_account") {
      setPayRail("bank_transfer");
      setPayProvider(b.provider);
    } else if (b.beneficiaryType === "mobile_money") {
      setPayRail("mobile_money");
      setPayProvider(b.provider);
    }
  }

  function submitForm(e: FormEvent, fn: () => void) {
    e.preventDefault();
    setFeedback(null);
    fn();
  }

  async function copyText(token: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/pay-request/${token}`);
      setCopiedToken(token);
      window.setTimeout(() => setCopiedToken(null), 1600);
    } catch {
      // Ignore
    }
  }

  const tabs: Array<{ id: HubTab; label: string; icon: typeof Send }> = [
    { id: "internal", label: "Wallet-to-Wallet", icon: Send },
    { id: "payout", label: "Bank & MoMo Payouts", icon: CalendarClock },
    { id: "fx", label: "FX Conversion", icon: ArrowLeftRight },
    { id: "bulk", label: "Bulk Transfers", icon: Layers },
    { id: "requests", label: "Request Money & QR", icon: QrCode },
  ];

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Treasury & Ledger"
        title="Transfer Hub"
        description="Execute instant internal wallet transfers, bank & mobile money payouts, scheduled or recurring disbursements, cross-currency FX swaps, bulk batches, and QR payment requests."
      />

      {feedback && (
        <div className={`notice ${feedback.kind === "success" ? "notice-info" : "notice-error"}`} role="status">
          <span>{feedback.text}</span>
          <button type="button" className="ml-auto text-xs underline" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Clean hairline tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-[12px] font-semibold transition ${
                active
                  ? "border-[#059669] text-[#0B1220] dark:text-white"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
              }`}
            >
              <Icon size={14} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Internal Wallet-to-Wallet */}
      {tab === "internal" && (
        <form
          onSubmit={(e) => submitForm(e, () => internalMutation.mutate(undefined))}
          className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
            Instant internal wallet-to-wallet transfer
          </h2>
          <p className="mt-0.5 text-[12px] text-slate-500">
            Zero-fee atomic ledger transfer between any two SmartPay wallets of the same currency.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Source wallet
              <select
                value={intSourceId}
                onChange={(e) => setIntSourceId(e.target.value)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.currency} · {w.label} ({maskAmount(formatMinorUnits(w.availableMinor), balancesHidden)})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Destination wallet number (SPW-...)
              <input
                list="internal-wallet-options"
                required
                value={intDest}
                onChange={(e) => setIntDest(e.target.value)}
                placeholder="SPW-..."
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] dark:border-slate-700 dark:bg-slate-950"
              />
              <datalist id="internal-wallet-options">
                {wallets
                  .filter((w) => w.id !== intSourceId)
                  .map((w) => (
                    <option key={w.id} value={w.walletNumber}>
                      {w.label} ({w.currency})
                    </option>
                  ))}
              </datalist>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Amount
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={intAmount}
                onChange={(e) => setIntAmount(e.target.value)}
                placeholder="0.00"
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Memo (optional)
              <input
                value={intMemo}
                onChange={(e) => setIntMemo(e.target.value)}
                placeholder="e.g. Sub-account treasury sweep"
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={internalMutation.isPending}
              className="h-9 rounded-[5px] bg-[#059669] px-5 text-[12px] font-semibold text-white hover:bg-[#047857] disabled:opacity-60"
            >
              {internalMutation.isPending ? "Sending…" : "Send instant transfer"}
            </button>
          </div>
        </form>
      )}

      {/* Tab 2: Bank & Mobile Money Payouts (Instant / Scheduled / Recurring) */}
      {tab === "payout" && (
        <form
          onSubmit={(e) => submitForm(e, () => payoutMutation.mutate(undefined))}
          className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
            Bank account &amp; Mobile Money payouts
          </h2>
          <p className="mt-0.5 text-[12px] text-slate-500">
            Supports instant, scheduled, and recurring disbursements. Large payouts automatically route through your dual-control approval policy.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Source wallet
              <select
                value={paySourceId}
                onChange={(e) => setPaySourceId(e.target.value)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.currency} · {w.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Saved beneficiary (optional)
              <select
                value={payBeneficiaryId}
                onChange={(e) => selectBeneficiary(e.target.value)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">Enter manually…</option>
                {(beneficiariesQuery.data ?? []).map((b) => {
                  const statusLabel =
                    b.trustStatus === "blocked"
                      ? " [BLOCKED]"
                      : b.trustStatus === "trusted" || b.verified
                        ? " [Trusted]"
                        : " [Cooling off]";
                  return (
                    <option key={b.id} value={b.id}>
                      {b.label} · {b.provider} ({b.accountNumber}){statusLabel}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Payout rail
              <select
                value={payRail}
                onChange={(e) => {
                  const next = e.target.value as "bank_transfer" | "mobile_money";
                  setPayRail(next);
                  setPayProvider(next === "bank_transfer" ? "instant_bank" : "mtn_momo");
                }}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="bank_transfer">Bank Account</option>
                <option value="mobile_money">Mobile Money</option>
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Provider / network
              <select
                value={payProvider}
                onChange={(e) => setPayProvider(e.target.value)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {(payRail === "bank_transfer" ? BANK_PROVIDERS : MOMO_PROVIDERS).map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Recipient name
              <input
                required
                value={payLabel}
                onChange={(e) => setPayLabel(e.target.value)}
                placeholder="e.g. Acme Suppliers Ltd"
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Account / Phone number
              <input
                required
                value={payAccount}
                onChange={(e) => setPayAccount(e.target.value)}
                placeholder={payRail === "mobile_money" ? "+233 24 000 0000" : "IBAN / Account number"}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Amount
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Schedule
              <select
                value={paySchedule}
                onChange={(e) => setPaySchedule(e.target.value as "instant" | "scheduled" | "recurring")}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="instant">Instant execution</option>
                <option value="scheduled">Scheduled date</option>
                <option value="recurring">Recurring payout</option>
              </select>
            </label>
            {paySchedule !== "instant" ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                  Run date
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2 text-[12px] dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                {paySchedule === "recurring" && (
                  <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                    Frequency
                    <select
                      value={payRecurrence}
                      onChange={(e) => setPayRecurrence(e.target.value as "daily" | "weekly" | "biweekly" | "monthly")}
                      className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2 text-[12px] dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="biweekly">Biweekly</option>
                      <option value="monthly">Monthly</option>
                    </select>
                  </label>
                )}
              </div>
            ) : (
              <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Memo
                <input
                  value={payMemo}
                  onChange={(e) => setPayMemo(e.target.value)}
                  placeholder="Invoice or settlement ref"
                  className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            )}
          </div>
          {(() => {
            const selectedBen = (beneficiariesQuery.data ?? []).find((b) => b.id === payBeneficiaryId);
            if (!selectedBen) return null;
            if (selectedBen.trustStatus === "blocked") {
              return (
                <div className="mt-4 rounded-[5px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                  This beneficiary is <strong>blocked</strong> by workspace policy. Payouts to it are disabled until an admin restores it in Saved Beneficiaries.
                </div>
              );
            }
            if (selectedBen.trustStatus !== "trusted" && !selectedBen.verified) {
              return (
                <div className="mt-4 rounded-[5px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  This beneficiary is in <strong>cooling-off protection</strong>. High-value payouts will prompt for step-up verification until it is trusted or the cooling-off period expires.
                </div>
              );
            }
            return null;
          })()}
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={
                payoutMutation.isPending ||
                (beneficiariesQuery.data ?? []).find((b) => b.id === payBeneficiaryId)?.trustStatus === "blocked"
              }
              className="h-9 rounded-[5px] bg-[#059669] px-5 text-[12px] font-semibold text-white hover:bg-[#047857] disabled:opacity-60"
            >
              {payoutMutation.isPending ? "Submitting…" : paySchedule === "instant" ? "Send payout" : "Schedule payout"}
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: FX Conversion */}
      {tab === "fx" && (
        <div className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
            Cross-currency FX wallet conversion
          </h2>
          <p className="mt-0.5 text-[12px] text-slate-500">
            Two-leg atomic swap between any two active currency wallets with a transparent 0.50% FX spread.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              From wallet
              <select
                value={fxSourceId}
                onChange={(e) => {
                  setFxSourceId(e.target.value);
                  setFxQuote(null);
                }}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.currency} · {w.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              To wallet
              <select
                value={fxTargetId}
                onChange={(e) => {
                  setFxTargetId(e.target.value);
                  setFxQuote(null);
                }}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              >
                {wallets
                  .filter((w) => w.id !== fxSourceId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.currency} · {w.label}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Source amount ({fxSource?.currency ?? "USD"})
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={fxAmount}
                onChange={(e) => {
                  setFxAmount(e.target.value);
                  setFxQuote(null);
                }}
                className="mt-1 h-9 w-full rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>

          {fxQuote && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-slate-200 bg-[#F7F8FA] px-4 py-3 text-[12px] dark:border-slate-700 dark:bg-slate-950">
              <div>
                <p className="font-mono text-[11px] text-slate-500">
                  1 {fxQuote.sourceCurrency} = {fxQuote.rateText} {fxQuote.targetCurrency} · Fee:{" "}
                  {formatMinorUnits(fxQuote.feeMinor)} {fxQuote.sourceCurrency}
                </p>
                <p className="mt-0.5 font-mono text-[15px] font-bold text-[#059669] dark:text-emerald-400">
                  You receive {formatMinorUnits(fxQuote.targetAmountMinor)} {fxQuote.targetCurrency}
                </p>
              </div>
              <button
                type="button"
                disabled={fxConvertMutation.isPending}
                onClick={() => fxConvertMutation.mutate()}
                className="h-9 rounded-[5px] bg-[#059669] px-5 text-[12px] font-semibold text-white hover:bg-[#047857]"
              >
                {fxConvertMutation.isPending ? "Converting…" : "Execute FX swap"}
              </button>
            </div>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => fxQuoteMutation.mutate()}
              disabled={fxQuoteMutation.isPending || !fxSource || !fxTarget || fxSource.currency === fxTarget.currency}
              className="h-9 rounded-[5px] border border-slate-200 bg-white px-4 text-[12px] font-semibold text-[#0B1220] hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {fxQuoteMutation.isPending ? "Quoting…" : "Get live FX quote"}
            </button>
          </div>
        </div>
      )}

      {/* Tab 4: Bulk Transfers */}
      {tab === "bulk" && (
        <form
          onSubmit={(e) => submitForm(e, () => bulkMutation.mutate(undefined))}
          className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
                Bulk multi-recipient transfers
              </h2>
              <p className="text-[12px] text-slate-500">
                Pay up to 25 wallets, banks, or mobile money recipients in a single batch.
              </p>
            </div>
            <select
              value={bulkSourceId}
              onChange={(e) => setBulkSourceId(e.target.value)}
              className="h-8 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[12px] dark:border-slate-700 dark:bg-slate-950"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  Source: {w.currency} · {w.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-4 space-y-2.5">
            {bulkRows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  placeholder="Recipient"
                  value={row.recipient}
                  onChange={(e) =>
                    setBulkRows((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, recipient: e.target.value } : r))
                    )
                  }
                  className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[12px] sm:col-span-3 dark:border-slate-700 dark:bg-slate-950"
                />
                <select
                  value={row.destinationRail}
                  onChange={(e) => {
                    const rail = e.target.value as BulkRow["destinationRail"];
                    setBulkRows((rows) =>
                      rows.map((r, i) =>
                        i === idx
                          ? {
                              ...r,
                              destinationRail: rail,
                              subProvider:
                                rail === "smartpay_wallet"
                                  ? "internal_ledger"
                                  : rail === "bank_transfer"
                                    ? "instant_bank"
                                    : "mtn_momo",
                            }
                          : r
                      )
                    );
                  }}
                  className="h-9 rounded-[5px] border border-slate-200 bg-white px-2 text-[12px] sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="mobile_money">MoMo</option>
                  <option value="bank_transfer">Bank</option>
                  <option value="smartpay_wallet">SP Wallet</option>
                </select>
                <input
                  placeholder="Account / Phone / SPW-..."
                  value={row.accountNumber}
                  onChange={(e) =>
                    setBulkRows((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, accountNumber: e.target.value } : r))
                    )
                  }
                  className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 font-mono text-[12px] sm:col-span-3 dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Amount"
                  value={row.amount}
                  onChange={(e) =>
                    setBulkRows((rows) =>
                      rows.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                    )
                  }
                  className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 font-mono text-[12px] tabular-nums sm:col-span-3 dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => setBulkRows((rows) => (rows.length > 1 ? rows.filter((_, i) => i !== idx) : rows))}
                  className="flex h-9 items-center justify-center rounded-[5px] border border-slate-200 text-slate-400 hover:text-rose-600 sm:col-span-1 dark:border-slate-700"
                  aria-label="Remove row"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={() =>
                setBulkRows((rows) => [
                  ...rows,
                  { recipient: "", accountNumber: "", destinationRail: "mobile_money", subProvider: "mtn_momo", amount: "", memo: "" },
                ])
              }
              className="inline-flex h-8 items-center gap-1 rounded-[5px] border border-slate-200 px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
            >
              <Plus size={13} />
              Add recipient
            </button>
            <div className="flex items-center gap-4">
              <span className="font-mono text-[12px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                Batch total: {bulkTotal.toFixed(2)}
              </span>
              <button
                type="submit"
                disabled={bulkMutation.isPending}
                className="h-9 rounded-[5px] bg-[#059669] px-5 text-[12px] font-semibold text-white hover:bg-[#047857]"
              >
                {bulkMutation.isPending ? "Running batch…" : "Execute bulk batch"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Tab 5: Request Money & QR */}
      {tab === "requests" && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => submitForm(e, () => createReqMutation.mutate())}
            className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
              Create request money link &amp; QR code
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-4">
              <select
                value={reqWalletId}
                onChange={(e) => setReqWalletId(e.target.value)}
                className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[12px] dark:border-slate-700 dark:bg-slate-950"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    Receive in: {w.currency} · {w.label}
                  </option>
                ))}
              </select>
              <input
                required
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder="Request title"
                className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={reqAmount}
                onChange={(e) => setReqAmount(e.target.value)}
                placeholder="Amount"
                className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={createReqMutation.isPending}
                className="h-9 rounded-[5px] bg-[#059669] px-4 text-[12px] font-semibold text-white hover:bg-[#047857]"
              >
                {createReqMutation.isPending ? "Generating…" : "Generate link & QR"}
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(requestsQuery.data ?? []).map((req) => (
              <div
                key={req.id}
                className="flex items-start gap-4 rounded-[6px] border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <RequestQrMatrix value={req.token} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
                      {req.title}
                    </p>
                    <span className="rounded-[3px] border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600 dark:border-slate-700 dark:text-slate-300">
                      {req.status}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[15px] font-bold tabular-nums text-[#059669] dark:text-emerald-400">
                    {formatMinorUnits(req.amountMinor)} {req.currency}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-400">Token: {req.token}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void copyText(req.token)}
                      className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      {copiedToken === req.token ? <Check size={12} /> : <Copy size={12} />}
                      Copy link
                    </button>
                    {req.status === "pending" && wallets.some((w) => w.id !== req.recipientWalletId && w.currency === req.currency) && (
                      <button
                        type="button"
                        onClick={() => {
                          const payer = wallets.find((w) => w.id !== req.recipientWalletId && w.currency === req.currency);
                          if (payer) payReqMutation.mutate({ id: req.id, payerWalletId: payer.id });
                        }}
                        className="rounded-[4px] bg-[#0B1220] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-[#0B1220]"
                      >
                        Settle from wallet
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transfers History Table */}
      <section className="rounded-[6px] border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
            Recent wallet transfers
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-slate-200 bg-[#F7F8FA] text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
              <tr>
                <th className="px-5 py-2.5">Type</th>
                <th className="px-4 py-2.5">Destination</th>
                <th className="px-4 py-2.5">Schedule</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-5 py-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(transfersQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No transfers executed yet.
                  </td>
                </tr>
              ) : (
                (transfersQuery.data ?? []).map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium capitalize text-[#0B1220] dark:text-slate-100">
                        {tr.transferType.replaceAll("_", " ")}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {new Date(tr.createdAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      <p>{tr.destinationLabel}</p>
                      <p className="text-[11px] text-slate-400">
                        {tr.destinationRail.replaceAll("_", " ")}
                        {tr.destinationSubProvider ? ` · ${tr.destinationSubProvider}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-500">
                      {tr.scheduleKind}
                      {tr.recurrenceRule ? ` (${tr.recurrenceRule})` : ""}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-700 dark:text-slate-300">
                      {tr.status.replaceAll("_", " ")}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums text-[#0B1220] dark:text-slate-100">
                      {maskAmount(formatMinorUnits(tr.amountMinor), balancesHidden)} {tr.currency}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <StepUpModal
        open={Boolean(pendingStepUp)}
        actionType={pendingStepUp?.actionType ?? "wallet_payout"}
        actionLabel={pendingStepUp?.actionLabel ?? "Authorize transfer"}
        targetId={pendingStepUp?.targetId}
        mfaEnabled={mfaEnabled}
        onClose={() => setPendingStepUp(null)}
        onVerified={(proofToken) => {
          const action = pendingStepUp;
          setPendingStepUp(null);
          if (!action) return;
          if (action.actionType === "wallet_transfer") {
            internalMutation.mutate(proofToken);
          } else if (action.actionType === "wallet_payout") {
            payoutMutation.mutate(proofToken);
          } else if (action.actionType === "wallet_bulk_transfer") {
            bulkMutation.mutate(proofToken);
          } else if (action.actionType === "wallet_request_pay" && action.payRequestPayload) {
            payReqMutation.mutate({
              id: action.payRequestPayload.id,
              payerWalletId: action.payRequestPayload.payerWalletId,
              stepUpToken: proofToken,
            });
          }
        }}
      />
    </div>
  );
}
