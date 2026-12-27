import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Smartphone, Trash2, Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { portalApi, type SupportedCurrency } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];

export default function BeneficiariesPage() {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState("");
  const [beneficiaryType, setBeneficiaryType] = useState<"bank_account" | "mobile_money" | "smartpay_wallet">("bank_account");
  const [currency, setCurrency] = useState<SupportedCurrency>("USD");
  const [provider, setProvider] = useState("instant_bank");
  const [accountNumber, setAccountNumber] = useState("");
  const [routingCode, setRoutingCode] = useState("");
  const [country, setCountry] = useState("GH");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const listQuery = useQuery({
    queryKey: ["wallet-beneficiaries"],
    queryFn: portalApi.getWalletBeneficiaries,
  });

  const createMutation = useMutation({
    mutationFn: portalApi.createWalletBeneficiary,
    onSuccess: async () => {
      setFeedback({ kind: "success", text: "Beneficiary saved." });
      setLabel("");
      setAccountNumber("");
      setRoutingCode("");
      await queryClient.invalidateQueries({ queryKey: ["wallet-beneficiaries"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not save beneficiary." }),
  });

  const deleteMutation = useMutation({
    mutationFn: portalApi.deleteWalletBeneficiary,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["wallet-beneficiaries"] });
    },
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
        description="Store verified bank accounts, mobile money numbers, and SmartPay wallet IDs for faster payouts."
      />

      {feedback && (
        <div className={`notice ${feedback.kind === "success" ? "notice-info" : "notice-error"}`}>
          {feedback.text}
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
            disabled={createMutation.isPending}
            className="h-9 rounded-[5px] bg-[#059669] px-4 text-[12px] font-semibold text-white hover:bg-[#047857]"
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
            return (
              <div key={b.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-[5px] border border-slate-200 bg-[#F7F8FA] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    <Icon size={15} />
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
                      {b.label} <span className="font-mono text-[11px] font-normal text-slate-400">· {b.currency}</span>
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {b.provider} · {b.accountNumber} · {b.country}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(b.id)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-slate-200 text-slate-400 hover:text-rose-600 dark:border-slate-700"
                  aria-label={`Delete ${b.label}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
