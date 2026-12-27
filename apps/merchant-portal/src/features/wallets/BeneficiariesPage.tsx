import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Building2, Clock, Plus, ShieldCheck, Smartphone, Trash2, Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError, portalApi, type SupportedCurrency, type WalletBeneficiaryRecord } from "../../api";
import { StepUpModal } from "../../components/security/StepUpModal";
import { PageHeader } from "../../components/ui/PageHeader";
import { securityPortalApi } from "../../security-api";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];

function trustBadge(status: WalletBeneficiaryRecord["trustStatus"], verified: boolean) {
  const effective = status ?? (verified ? "trusted" : "cooling_off");
  if (effective === "trusted") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400">
        <ShieldCheck size={11} />
        Trusted
      </span>
    );
  }
  if (effective === "blocked") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[3px] border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-400">
        <Ban size={11} />
        Blocked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
      <Clock size={11} />
      Cooling off
    </span>
  );
}

export default function BeneficiariesPage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const canTrust = session.scopes.includes("policies:write");
  const canManage = session.scopes.includes("transfers:write");
  const [label, setLabel] = useState("");
  const [beneficiaryType, setBeneficiaryType] = useState<"bank_account" | "mobile_money" | "smartpay_wallet">("bank_account");
  const [currency, setCurrency] = useState<SupportedCurrency>("USD");
  const [provider, setProvider] = useState("instant_bank");
  const [accountNumber, setAccountNumber] = useState("");
  const [routingCode, setRoutingCode] = useState("");
  const [country, setCountry] = useState("GH");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [pendingTrust, setPendingTrust] = useState<WalletBeneficiaryRecord | null>(null);

  const securityOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaEnabled = securityOverviewQuery.data?.mfaEnabled ?? true;

  const listQuery = useQuery({
    queryKey: ["wallet-beneficiaries"],
    queryFn: portalApi.getWalletBeneficiaries,
  });

  const createMutation = useMutation({
    mutationFn: portalApi.createWalletBeneficiary,
    onSuccess: async () => {
      setFeedback({
        kind: "success",
        text: "Beneficiary saved in cooling-off protection. Large payouts require step-up verification until trusted or the cooling-off window ends.",
      });
      setLabel("");
      setAccountNumber("");
      setRoutingCode("");
      await queryClient.invalidateQueries({ queryKey: ["wallet-beneficiaries"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not save beneficiary." }),
  });

  const trustMutation = useMutation({
    mutationFn: ({
      id,
      trustStatus,
      stepUpToken,
    }: {
      id: string;
      trustStatus: "trusted" | "cooling_off" | "blocked";
      stepUpToken?: string;
    }) => portalApi.updateWalletBeneficiaryTrust(id, trustStatus, stepUpToken),
    onSuccess: async (updated) => {
      setPendingTrust(null);
      setFeedback({
        kind: "success",
        text: `Beneficiary "${updated.label}" marked ${updated.trustStatus?.replaceAll("_", " ") ?? "updated"}.`,
      });
      await queryClient.invalidateQueries({ queryKey: ["wallet-beneficiaries"] });
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required" && variables.trustStatus === "trusted") {
        const target = (listQuery.data ?? []).find((b) => b.id === variables.id) ?? null;
        if (target) {
          setPendingTrust(target);
          return;
        }
      }
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update beneficiary status.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: portalApi.deleteWalletBeneficiary,
    onSuccess: async () => {
      setFeedback({ kind: "success", text: "Beneficiary removed." });
      await queryClient.invalidateQueries({ queryKey: ["wallet-beneficiaries"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not remove beneficiary." }),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate({
      label: label.trim(),
      beneficiaryType,
      currency,
      provider: provider.trim(),
      accountNumber: accountNumber.trim(),
      routingCode: routingCode.trim() || undefined,
      country: country.trim().toUpperCase(),
    });
  }

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Treasury & Ledger"
        title="Saved beneficiaries"
        description="Store bank accounts, mobile money numbers, and SmartPay wallet IDs. Newly added recipients start in cooling-off protection until trusted by an admin."
      />

      {feedback && (
        <div className={`notice ${feedback.kind === "success" ? "notice-info" : "notice-error"}`} role={feedback.kind === "error" ? "alert" : "status"}>
          <span>{feedback.text}</span>
          <button type="button" className="ml-auto text-xs underline" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-[6px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-[#0B1220] dark:text-slate-100">
          <Plus size={15} />
          Add beneficiary
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <input
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Beneficiary name"
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={beneficiaryType}
            onChange={(e) => {
              const t = e.target.value as typeof beneficiaryType;
              setBeneficiaryType(t);
              setProvider(t === "bank_account" ? "instant_bank" : t === "mobile_money" ? "mtn_momo" : "internal_ledger");
            }}
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="bank_account">Bank Account</option>
            <option value="mobile_money">Mobile Money</option>
            <option value="smartpay_wallet">SmartPay Wallet</option>
          </select>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-2.5 text-[13px] dark:border-slate-700 dark:bg-slate-950"
          >
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input
            required
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            placeholder="Provider (e.g. mtn_momo, sepa)"
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
            placeholder="Account / Phone / SPW-..."
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            value={routingCode}
            onChange={(e) => setRoutingCode(e.target.value)}
            placeholder="Routing / SWIFT (optional)"
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            maxLength={2}
            value={country}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
            placeholder="Country ISO (GH)"
            className="h-9 rounded-[5px] border border-slate-200 bg-white px-3 font-mono text-[13px] uppercase dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            disabled={createMutation.isPending || !canManage}
            className="h-9 rounded-[5px] bg-[#059669] px-4 text-[12px] font-semibold text-white hover:bg-[#047857] disabled:opacity-60"
          >
            {createMutation.isPending ? "Saving…" : "Save beneficiary"}
          </button>
        </div>
      </form>

      <div className="divide-y divide-slate-100 overflow-hidden rounded-[6px] border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {(listQuery.data ?? []).length === 0 ? (
          <p className="px-5 py-8 text-center text-[13px] text-slate-500">
            No saved beneficiaries yet.
          </p>
        ) : (
          (listQuery.data ?? []).map((b) => {
            const Icon =
              b.beneficiaryType === "bank_account"
                ? Building2
                : b.beneficiaryType === "mobile_money"
                  ? Smartphone
                  : Wallet;
            const status = b.trustStatus ?? (b.verified ? "trusted" : "cooling_off");
            return (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-[5px] border border-slate-200 bg-[#F7F8FA] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    <Icon size={15} />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
                        {b.label}{" "}
                        <span className="font-mono text-[11px] font-normal text-slate-400">· {b.currency}</span>
                      </p>
                      {trustBadge(b.trustStatus, b.verified)}
                    </div>
                    <p className="font-mono text-[11px] text-slate-500">
                      {b.provider} · {b.accountNumber} · {b.country}
                      {b.addedByEmail ? ` · Added by ${b.addedByEmail}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canTrust && status !== "trusted" && (
                    <button
                      type="button"
                      disabled={trustMutation.isPending}
                      onClick={() => trustMutation.mutate({ id: b.id, trustStatus: "trusted" })}
                      className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400"
                    >
                      <ShieldCheck size={12} />
                      Mark trusted
                    </button>
                  )}
                  {canManage && status !== "cooling_off" && (
                    <button
                      type="button"
                      disabled={trustMutation.isPending}
                      onClick={() => trustMutation.mutate({ id: b.id, trustStatus: "cooling_off" })}
                      className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-slate-200 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                    >
                      <Clock size={12} />
                      Cooling off
                    </button>
                  )}
                  {canManage && status !== "blocked" && (
                    <button
                      type="button"
                      disabled={trustMutation.isPending}
                      onClick={() => trustMutation.mutate({ id: b.id, trustStatus: "blocked" })}
                      className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-rose-200 px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400"
                    >
                      <Ban size={12} />
                      Block
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(b.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-slate-200 text-slate-400 hover:text-rose-600 dark:border-slate-700"
                      aria-label={`Delete ${b.label}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <StepUpModal
        open={Boolean(pendingTrust)}
        actionType="beneficiary_trust"
        actionLabel={
          pendingTrust
            ? `Trust beneficiary "${pendingTrust.label}" (${pendingTrust.provider})`
            : "Trust beneficiary"
        }
        targetId={pendingTrust?.id ?? null}
        mfaEnabled={mfaEnabled}
        onClose={() => setPendingTrust(null)}
        onVerified={(proofToken) => {
          const target = pendingTrust;
          setPendingTrust(null);
          if (!target) return;
          trustMutation.mutate({ id: target.id, trustStatus: "trusted", stepUpToken: proofToken });
        }}
      />
    </div>
  );
}
