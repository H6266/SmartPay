import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Play, Plus, ShieldAlert, Trash2, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  portalApi,
  type FraudRuleType,
  type FraudSimulationResult,
  type SupportedCurrency,
  type SupportedPaymentMethod,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];
const METHODS: SupportedPaymentMethod[] = [
  "card",
  "mobile_money",
  "bank_transfer",
  "digital_wallet",
  "ussd",
  "qr",
  "tap",
  "smartpay_wallet",
];
const RULE_TYPES: Array<{ id: FraudRuleType; label: string; hint: string }> = [
  { id: "amount_gt", label: "Amount greater than", hint: "Minor units, e.g. 500000" },
  { id: "amount_gte", label: "Amount at least", hint: "Minor units, e.g. 250000" },
  { id: "velocity_1h_count", label: "1-hour velocity > N", hint: "Count, e.g. 5" },
  { id: "recent_failures_gt", label: "30m failures >= N", hint: "Count, e.g. 3" },
  { id: "daily_volume_gt", label: "24h currency volume > N", hint: "Minor units, e.g. 1000000" },
  { id: "daily_customer_volume_gt", label: "Customer 24h volume > N", hint: "Minor units per email, e.g. 500000" },
  { id: "new_email_high_amount", label: "First-time email amount > N", hint: "Minor units, e.g. 100000" },
  { id: "country_blocked", label: "Blocked countries", hint: "Comma-separated ISO codes, e.g. XX,YY" },
  { id: "email_blocked", label: "Blocked email substring", hint: "Domain or email, e.g. @fraud.invalid" },
  { id: "rail_risk", label: "High-risk rails", hint: "Comma-separated rails, e.g. card,ussd" },
];

type Tab = "rules" | "simulator" | "queue";

export default function RiskEnginePage() {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("queue");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Rule creation form state (explicit values required)
  const [ruleName, setRuleName] = useState("");
  const [ruleDesc, setRuleDesc] = useState("");
  const [ruleType, setRuleType] = useState<FraudRuleType | "">("");
  const [ruleValue, setRuleValue] = useState("");
  const [ruleCurrency, setRuleCurrency] = useState<SupportedCurrency | "">("");
  const [ruleWeight, setRuleWeight] = useState("");
  const [ruleAction, setRuleAction] = useState<"" | "approve" | "review" | "decline">("");

  // Simulator state
  const [simAmount, setSimAmount] = useState("");
  const [simCurrency, setSimCurrency] = useState<SupportedCurrency | "">("");
  const [simMethod, setSimMethod] = useState<SupportedPaymentMethod | "">("");
  const [simEmail, setSimEmail] = useState("");
  const [simCountry, setSimCountry] = useState("");
  const [simResult, setSimResult] = useState<FraudSimulationResult | null>(null);

  // Review notes keyed by evaluation id
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const rulesQuery = useQuery({ queryKey: ["risk-rules"], queryFn: portalApi.getRiskRules });
  const evalsQuery = useQuery({ queryKey: ["risk-evaluations"], queryFn: portalApi.getRiskEvaluations });

  const createRuleMutation = useMutation({
    mutationFn: portalApi.createRiskRule,
    onSuccess: (created) => {
      setFeedback({ kind: "success", text: `Rule "${created.name}" saved.` });
      setRuleName("");
      setRuleDesc("");
      setRuleType("");
      setRuleValue("");
      setRuleCurrency("");
      setRuleWeight("");
      setRuleAction("");
      void queryClient.invalidateQueries({ queryKey: ["risk-rules"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not save rule." }),
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => portalApi.updateRiskRule(id, { active }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["risk-rules"] }),
  });

  const deleteRuleMutation = useMutation({
    mutationFn: portalApi.deleteRiskRule,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["risk-rules"] }),
  });

  const simulateMutation = useMutation({
    mutationFn: portalApi.simulateRisk,
    onSuccess: (res) => {
      setSimResult(res);
      setFeedback(null);
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Simulation failed." }),
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, decision, notes }: { id: string; decision: "approve" | "decline"; notes: string }) =>
      portalApi.resolveRiskEvaluation(id, { decision, notes }),
    onSuccess: (res) => {
      setFeedback({ kind: "success", text: `Review ${res.decision}: transaction is now ${res.status}.` });
      void queryClient.invalidateQueries({ queryKey: ["risk-evaluations"] });
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["merchant-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["ledger"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to resolve review." }),
  });

  const canWrite = session.scopes.includes("risk:write");
  const pendingCount = (evalsQuery.data ?? []).filter((e) => e.decision === "review" && !e.resolvedAt).length;
  const activeRuleHint = RULE_TYPES.find((r) => r.id === ruleType)?.hint ?? "Threshold or comma-separated match list";

  function handleRuleSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const weight = Number(ruleWeight);
    if (!ruleName.trim() || !ruleType || !ruleValue.trim()) {
      setFeedback({ kind: "error", text: "Provide a rule name, rule type, and threshold value." });
      return;
    }
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      setFeedback({ kind: "error", text: "Weight must be a whole number between 0 and 100." });
      return;
    }
    createRuleMutation.mutate({
      name: ruleName.trim(),
      description: ruleDesc.trim(),
      ruleType,
      valueText: ruleValue.trim(),
      currency: ruleCurrency || null,
      weight,
      actionOverride: ruleAction || null,
    });
  }

  function handleSimulate(e: FormEvent) {
    e.preventDefault();
    const amountMinor = Number(simAmount);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !simCurrency || !simMethod) {
      setFeedback({ kind: "error", text: "Enter a positive minor-unit amount, currency, and payment rail." });
      return;
    }
    simulateMutation.mutate({
      amountMinor,
      currency: simCurrency,
      paymentMethod: simMethod,
      customerEmail: simEmail.trim() || undefined,
      customerCountry: simCountry.trim().toUpperCase() || undefined,
    });
  }

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="RISK & FRAUD"
        title="Fraud and risk engine"
        description="Deterministic PostgreSQL velocity checks, configurable merchant rules, dry-run simulation, and manual review decisions."
        actions={
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1a2e] p-0.5" role="tablist">
            {(
              [
                ["queue", `Review queue (${pendingCount})`],
                ["rules", "Rules"],
                ["simulator", "Simulator"],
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
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === id ? "bg-emerald-600 dark:bg-emerald-600 text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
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

      {tab === "queue" && (
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Fraud evaluations & review inbox</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{evalsQuery.data?.length ?? 0} recent evaluations</span>
          </div>
          {evalsQuery.isPending && <div className="table-state">Loading evaluations…</div>}
          {evalsQuery.isError && <div className="table-state table-error">{evalsQuery.error.message}</div>}
          {evalsQuery.data?.length === 0 && (
            <div className="table-state">
              <ShieldAlert size={20} className="mx-auto mb-2 text-[#788981]" />
              No payments have been evaluated yet. Run a payment or checkout session to see risk scores here.
            </div>
          )}
          {evalsQuery.data && evalsQuery.data.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {evalsQuery.data.map((ev) => {
                const snap = ev.inputSnapshot;
                const needsReview = ev.decision === "review" && !ev.resolvedAt;
                return (
                  <article key={ev.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <code className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{ev.transactionId}</code>
                          <span>·</span>
                          <span className="tabular-nums font-semibold">Score {ev.score} / 100</span>
                          <span>·</span>
                          <span
                            className={`font-semibold uppercase ${
                              ev.decision === "decline"
                                ? "text-[#a33e37]"
                                : ev.decision === "review"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {ev.decision}
                          </span>
                          {ev.resolvedAt && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-600 dark:text-emerald-400">Resolved by {ev.reviewerEmail}</span>
                            </>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {snap.amountMinor ? `${formatMinorUnits(String(snap.amountMinor))} ${String(snap.currency ?? "")}` : ""}{" "}
                          {snap.paymentMethod ? `· ${String(snap.paymentMethod).replaceAll("_", " ")}` : ""}{" "}
                          {snap.customerEmail ? `· ${String(snap.customerEmail)}` : ""}{" "}
                          {snap.customerCountry ? `· ${String(snap.customerCountry)}` : ""}
                        </p>
                        {ev.triggeredRules.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs text-[#4a5f54]">
                            {ev.triggeredRules.map((tr, i) => (
                              <li key={i}>
                                <strong>{tr.name}</strong> (+{tr.weight}) — {tr.reason}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-xs text-[#6e8177]">No risk rules triggered.</p>
                        )}
                      </div>
                      {needsReview && canWrite && (
                        <div className="flex flex-col gap-2 sm:w-72">
                          <input
                            className="text-input text-xs"
                            placeholder="Reviewer note (optional)"
                            value={reviewNotes[ev.id] ?? ""}
                            onChange={(e) => setReviewNotes((prev) => ({ ...prev, [ev.id]: e.target.value }))}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={resolveMutation.isPending}
                              onClick={() =>
                                resolveMutation.mutate({
                                  id: ev.id,
                                  decision: "approve",
                                  notes: reviewNotes[ev.id] ?? "",
                                })
                              }
                              className="button button-primary flex-1 text-xs"
                            >
                              <CheckCircle2 size={14} /> Approve & capture
                            </button>
                            <button
                              type="button"
                              disabled={resolveMutation.isPending}
                              onClick={() =>
                                resolveMutation.mutate({
                                  id: ev.id,
                                  decision: "decline",
                                  notes: reviewNotes[ev.id] ?? "",
                                })
                              }
                              className="button button-secondary flex-1 text-xs text-[#a33e37]"
                            >
                              <XCircle size={14} /> Decline
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {tab === "rules" && (
        <div className="space-y-5">
          {canWrite && (
            <form onSubmit={handleRuleSubmit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">Add fraud rule</h2>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Rule name *
                  <input className="text-input" value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Block high-risk country" required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Rule type *
                  <select className="text-input" value={ruleType} onChange={(e) => setRuleType(e.target.value as FraudRuleType)} required>
                    <option value="">Select type</option>
                    {RULE_TYPES.map((rt) => (
                      <option key={rt.id} value={rt.id}>{rt.label}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Threshold / match value *
                  <input className="text-input" value={ruleValue} onChange={(e) => setRuleValue(e.target.value)} placeholder={activeRuleHint} required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Risk weight (0–100) *
                  <input className="text-input tabular-nums" type="number" min={0} max={100} value={ruleWeight} onChange={(e) => setRuleWeight(e.target.value)} placeholder="45" required />
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Currency scope (optional)
                  <select className="text-input" value={ruleCurrency} onChange={(e) => setRuleCurrency(e.target.value as SupportedCurrency | "")}>
                    <option value="">All currencies</option>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Decision override
                  <select className="text-input" value={ruleAction} onChange={(e) => setRuleAction(e.target.value as "" | "approve" | "review" | "decline")}>
                    <option value="">Use cumulative score</option>
                    <option value="review">Force manual review</option>
                    <option value="decline">Force decline</option>
                    <option value="approve">Force approve</option>
                  </select>
                </label>
              </div>
              <label className="mt-3 grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Description
                <input className="text-input" value={ruleDesc} onChange={(e) => setRuleDesc(e.target.value)} placeholder="Explain why this rule triggers" />
              </label>
              <div className="mt-4 flex justify-end border-t border-slate-100 dark:border-slate-800 pt-3">
                <button type="submit" disabled={createRuleMutation.isPending} className="button button-primary">
                  <Plus size={15} /> {createRuleMutation.isPending ? "Saving…" : "Save rule"}
                </button>
              </div>
            </form>
          )}

          <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Active rules</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{rulesQuery.data?.length ?? 0} configured</span>
            </div>
            {rulesQuery.isPending && <div className="table-state">Loading rules…</div>}
            {rulesQuery.isError && <div className="table-state table-error">{rulesQuery.error.message}</div>}
            {rulesQuery.data && rulesQuery.data.length > 0 && (
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Condition</th>
                      <th>Weight</th>
                      <th>Override</th>
                      <th>Status</th>
                      {canWrite && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rulesQuery.data.map((rule) => (
                      <tr key={rule.id}>
                        <td>
                          <strong>{rule.name}</strong>
                          <small>{rule.description || rule.ruleType}</small>
                        </td>
                        <td className="font-mono text-xs">
                          {rule.ruleType} {rule.operator} {rule.valueText}
                          {rule.currency ? ` (${rule.currency})` : ""}
                        </td>
                        <td className="tabular-nums font-semibold">+{rule.weight}</td>
                        <td className="capitalize">{rule.actionOverride ?? "Score threshold"}</td>
                        <td className={rule.active ? "text-emerald-600 dark:text-emerald-400" : "text-[#84948c]"}>
                          {rule.active ? "Active" : "Paused"}
                        </td>
                        {canWrite && (
                          <td>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                className="text-action"
                                onClick={() => toggleRuleMutation.mutate({ id: rule.id, active: !rule.active })}
                              >
                                {rule.active ? "Pause" : "Enable"}
                              </button>
                              <button
                                type="button"
                                className="text-action text-danger"
                                onClick={() => deleteRuleMutation.mutate(rule.id)}
                                aria-label={`Delete ${rule.name}`}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "simulator" && (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          <form onSubmit={handleSimulate} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
            <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Dry-run rule simulator</h2>
            <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
              Evaluates your live PostgreSQL rules and historical velocity without creating a transaction or ledger entry.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Amount (minor units) *
                <input className="text-input tabular-nums" type="number" min={1} value={simAmount} onChange={(e) => setSimAmount(e.target.value)} placeholder="650000" required />
              </label>
              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Currency *
                <select className="text-input" value={simCurrency} onChange={(e) => setSimCurrency(e.target.value as SupportedCurrency)} required>
                  <option value="">Select currency</option>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Payment rail *
                <select className="text-input" value={simMethod} onChange={(e) => setSimMethod(e.target.value as SupportedPaymentMethod)} required>
                  <option value="">Select rail</option>
                  {METHODS.map((m) => (
                    <option key={m} value={m}>{m.replaceAll("_", " ")}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                Customer country (ISO)
                <input className="text-input uppercase" maxLength={2} value={simCountry} onChange={(e) => setSimCountry(e.target.value.toUpperCase())} placeholder="GH" />
              </label>
            </div>
            <label className="mt-3 grid gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              Customer email
              <input className="text-input" type="email" value={simEmail} onChange={(e) => setSimEmail(e.target.value)} placeholder="buyer@example.com" />
            </label>
            <div className="mt-4 flex justify-end border-t border-slate-100 dark:border-slate-800 pt-3">
              <button type="submit" disabled={simulateMutation.isPending} className="button button-primary">
                <Play size={14} /> {simulateMutation.isPending ? "Evaluating…" : "Run simulation"}
              </button>
            </div>
          </form>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">Simulation output</h2>
            {!simResult ? (
              <p className="text-xs text-[#6e8177]">Submit a sample payment to inspect its risk score, triggered rules, and velocity counters.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Risk score</span>
                    <div className="text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{simResult.score}<span className="text-sm font-normal text-slate-500 dark:text-slate-400"> / 100</span></div>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-slate-500 dark:text-slate-400">Decision</span>
                    <div className={`text-lg font-bold uppercase ${simResult.decision === "decline" ? "text-[#a33e37]" : simResult.decision === "review" ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                      {simResult.decision}
                    </div>
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5"><dt className="text-slate-500 dark:text-slate-400">1h txns</dt><dd className="mt-1 font-semibold">{simResult.velocity.txnsLastHour}</dd></div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5"><dt className="text-slate-500 dark:text-slate-400">30m fails</dt><dd className="mt-1 font-semibold">{simResult.velocity.failuresLast30m}</dd></div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5"><dt className="text-slate-500 dark:text-slate-400">24h vol</dt><dd className="mt-1 font-semibold">{formatMinorUnits(String(simResult.velocity.dailyVolumeMinor))}</dd></div>
                </dl>
                <div>
                  <h3 className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Triggered rules ({simResult.triggeredRules.length})</h3>
                  {simResult.triggeredRules.length === 0 ? (
                    <p className="text-xs text-[#6e8177]">Clean transaction — no rules matched.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-[#4a5f54]">
                      {simResult.triggeredRules.map((tr) => (
                        <li key={tr.ruleId} className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2">
                          <strong>{tr.name}</strong> (+{tr.weight}) · {tr.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
