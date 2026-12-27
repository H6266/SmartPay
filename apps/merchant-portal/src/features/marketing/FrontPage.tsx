import { useState } from "react";
import { ArrowRight, Check, Copy, Lock, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { SmartPayLogo } from "../../components/ui/SmartPayLogo";
import { ThemeToggleButton } from "../../theme-context";

type PreviewTab = "ledger" | "checkout" | "risk" | "approvals";

const PREVIEW_TABS: Array<{ id: PreviewTab; label: string }> = [
  { id: "ledger", label: "Ledger" },
  { id: "checkout", label: "Checkout" },
  { id: "risk", label: "Risk Engine" },
  { id: "approvals", label: "Approvals" },
];

const CAPABILITIES = [
  {
    number: "01",
    title: "Multi-Rail Acceptance & Hosted Checkout",
    summary:
      "Accept cards, mobile money, bank transfers, USSD, and QR payments through hosted checkout sessions and shareable payment links.",
    details: ["Payment links & session URLs", "Rail failover routing", "Receipt & invoice settlement"],
  },
  {
    number: "02",
    title: "Double-Entry Atomic Ledger & Settlement",
    summary:
      "Every authorized, captured, refunded, and settled event posts balanced debit and credit entries atomically inside PostgreSQL.",
    details: ["Zero-drift debit/credit parity", "Idempotency key enforcement", "Reconciliation exception log"],
  },
  {
    number: "03",
    title: "Deterministic Risk Engine & Fraud Controls",
    summary:
      "Evaluate velocity, amount thresholds, country rules, and method risk before capture with an interactive simulator and review queue.",
    details: ["Custom merchant rule weights", "Allow / Review / Block decisions", "Full evaluation audit trail"],
  },
  {
    number: "04",
    title: "Role-Based Governance & Dual Approvals",
    summary:
      "Separate makers from checkers across high-value payouts, refunds, and policy changes with scoped permissions and MFA enforcement.",
    details: ["Owner, Admin, Finance, Dev roles", "Configurable approval thresholds", "Immutable operator audit log"],
  },
];

const MERCHANT_DOMAINS = [
  { group: "Overview", items: "Executive Summary · Action Queue" },
  { group: "Payments", items: "Transactions · Accept Payments · Refunds · Disputes · Routing" },
  { group: "Treasury & Ledger", items: "Accounts · Double-Entry Journal · Transfers · Settlements · Reconciliation · FX" },
  { group: "Billing & Customers", items: "Customers · Invoices · Subscriptions · Tax & Receipts" },
  { group: "Risk & Governance", items: "Risk Engine · Review Queue · Approvals · Team & Roles · Activity" },
  { group: "Developers & Settings", items: "API Keys · Webhooks · Sandbox · KYB Profile · Passkeys" },
];

const ADMIN_DOMAINS = [
  { group: "Control Overview", items: "System Summary · Global Rail Health · Aggregates" },
  { group: "Merchants & Onboarding", items: "Directory · Access Requests · KYB Reviews · Suspensions" },
  { group: "Access & Identity", items: "Cross-Org Memberships · Staff MFA Policy · API Key Oversight" },
  { group: "Risk & Treasury", items: "Escalations · Settlement Batches · Ledger Parity · Disputes" },
  { group: "System & Audit", items: "Immutable Audit Log · Provider Health · Job Queue · Config" },
];

const PIPELINE_STEPS = [
  { index: "1", title: "Payment Rails", note: "Cards · MoMo · Bank · Links" },
  { index: "2", title: "Idempotency", note: "Deduplicated request lock" },
  { index: "3", title: "Risk Scoring", note: "Weighted rule evaluation" },
  { index: "4", title: "Atomic Ledger", note: "Balanced debit / credit post" },
  { index: "5", title: "Settlement", note: "Batches & signed webhooks" },
];

const SAMPLE_SNIPPET = `const intent = await smartpay.payments.create({
  amountMinor: 125000,
  currency: "USD",
  paymentMethod: "card",
  customerEmail: "finance@nordic-trade.example",
  idempotencyKey: "inv_2026_00841_capture",
});`;

function ProductDossierPreview() {
  const [activeTab, setActiveTab] = useState<PreviewTab>("ledger");

  return (
    <div className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
      {/* Dossier header bar */}
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
          <Lock size={12} strokeWidth={2} className="text-[#059669] dark:text-emerald-400" />
          <span>System Inspection</span>
        </div>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          REF · SP-2026-0418
        </span>
      </div>

      {/* Tab strip */}
      <div className="grid grid-cols-4 border-b border-slate-200 bg-[#F7F8FA] dark:border-slate-800 dark:bg-[#0A1322]">
        {PREVIEW_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-2 py-2.5 text-[12px] font-semibold whitespace-nowrap transition ${
                isActive
                  ? "border-[#059669] bg-white text-[#0B1220] dark:border-emerald-400 dark:bg-[#0D1829] dark:text-white"
                  : "border-transparent text-slate-500 hover:text-[#0B1220] dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab body */}
      <div className="min-h-[304px] p-5">
        {activeTab === "ledger" && (
          <div>
            <div className="mb-4 flex items-baseline justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  Journal Entry · Capture
                </div>
                <div className="mt-0.5 font-mono text-[13px] font-semibold text-[#0B1220] dark:text-slate-100">
                  jrn_8f21a904c1e8
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Parity Check</div>
                <div className="mt-0.5 text-[12px] font-semibold text-[#059669] dark:text-emerald-400">
                  Balanced (0.00 drift)
                </div>
              </div>
            </div>

            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Account</th>
                  <th className="py-2 px-2 text-right font-semibold">Debit</th>
                  <th className="py-2 pl-2 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[12px] tabular-nums dark:divide-slate-800/80">
                <tr>
                  <td className="py-2.5 pr-3 font-sans text-[#0B1220] dark:text-slate-200">
                    Processor Clearing (USD)
                  </td>
                  <td className="py-2.5 px-2 text-right text-[#0B1220] dark:text-slate-100">1,250.00</td>
                  <td className="py-2.5 pl-2 text-right text-slate-400">—</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-sans text-[#0B1220] dark:text-slate-200">
                    Merchant Available Balance
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-400">—</td>
                  <td className="py-2.5 pl-2 text-right text-[#0B1220] dark:text-slate-100">1,218.75</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 font-sans text-[#0B1220] dark:text-slate-200">
                    Processing Fee Revenue
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-400">—</td>
                  <td className="py-2.5 pl-2 text-right text-[#0B1220] dark:text-slate-100">31.25</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-300 font-mono text-[12px] font-semibold tabular-nums text-[#0B1220] dark:border-slate-700 dark:text-white">
                  <td className="pt-3 pr-3 font-sans text-[11px] uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                    Total Posted
                  </td>
                  <td className="pt-3 px-2 text-right">1,250.00</td>
                  <td className="pt-3 pl-2 text-right">1,250.00</td>
                </tr>
              </tfoot>
            </table>

            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-[11.5px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span>Committed inside single SQL transaction</span>
              <span className="font-mono text-[#0B1220] dark:text-slate-200">USD</span>
            </div>
          </div>
        )}

        {activeTab === "checkout" && (
          <div className="space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3.5 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  Invoice #INV-2026-0841
                </div>
                <div className="mt-0.5 text-[14px] font-semibold text-[#0B1220] dark:text-white">
                  Nordic Trade Advisory Ltd.
                </div>
              </div>
              <div className="text-right font-mono text-[20px] font-semibold tabular-nums text-[#0B1220] dark:text-white">
                $1,250.00
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                Enabled Payment Rails
              </div>
              {[
                { label: "Card (Visa / Mastercard)", meta: "3DS2 verified" },
                { label: "Bank Transfer (ACH / SEPA)", meta: "Instant reference" },
                { label: "Mobile Money", meta: "Direct push prompt" },
              ].map((rail, index) => (
                <div
                  key={rail.label}
                  className={`flex items-center justify-between border px-3.5 py-2.5 text-[12.5px] ${
                    index === 0
                      ? "border-[#059669] bg-emerald-50/40 dark:border-emerald-500/70 dark:bg-emerald-500/10"
                      : "border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0A1322]"
                  }`}
                >
                  <span className="font-medium text-[#0B1220] dark:text-slate-100">{rail.label}</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">{rail.meta}</span>
                </div>
              ))}
            </div>

            <div className="pt-1">
              <Link
                to="/checkout/demo"
                className="flex h-10 w-full items-center justify-center gap-2 bg-[#0B1220] text-[12.5px] font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <span>Open Checkout Preview</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        )}

        {activeTab === "risk" && (
          <div>
            <div className="mb-4 flex items-baseline justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  Deterministic Score
                </div>
                <div className="mt-0.5 font-mono text-[22px] font-semibold tabular-nums text-[#0B1220] dark:text-white">
                  34 <span className="text-[12px] font-normal text-slate-400">/ 100</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Outcome</div>
                <div className="mt-0.5 text-[12.5px] font-semibold text-[#059669] dark:text-emerald-400">
                  Allow · Capture
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-[12.5px] dark:divide-slate-800/80">
              {[
                { rule: "Amount above $1,000 threshold", weight: "+14", state: "Matched" },
                { rule: "Velocity: 2 attempts / 10 min", weight: "+10", state: "Within limit" },
                { rule: "Billing country mismatch check", weight: "+0", state: "Clear" },
                { rule: "Returning verified customer", weight: "-10", state: "Mitigant" },
                { rule: "High-value review band (> 65)", weight: "0", state: "Clear" },
              ].map((row) => (
                <div key={row.rule} className="flex items-center justify-between py-2.5">
                  <span className="text-[#0B1220] dark:text-slate-200">{row.rule}</span>
                  <div className="flex shrink-0 items-center gap-4">
                    <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-400">
                      {row.state}
                    </span>
                    <span className="w-9 text-right font-mono text-[12px] tabular-nums text-[#0B1220] dark:text-slate-100">
                      {row.weight}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "approvals" && (
          <div className="space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  Dual-Control Policy
                </div>
                <div className="mt-0.5 text-[14px] font-semibold text-[#0B1220] dark:text-white">
                  Treasury Payout · Over $10,000
                </div>
              </div>
              <span className="font-mono text-[12px] font-semibold tabular-nums text-[#0B1220] dark:text-white">
                $24,500.00
              </span>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {[
                { step: "Initiated (Maker)", actor: "Claire Okafor · Finance", status: "Signed · 09:14 UTC" },
                { step: "Second Review (Checker)", actor: "David Mensah · Admin", status: "Pending signature" },
              ].map((item) => (
                <div key={item.step} className="flex items-center justify-between px-3.5 py-3 text-[12.5px]">
                  <div>
                    <div className="font-semibold text-[#0B1220] dark:text-slate-100">{item.step}</div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400">{item.actor}</div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {item.status}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
              <ShieldCheck size={14} className="shrink-0 text-[#059669] dark:text-emerald-400" />
              <span>Maker cannot self-approve. Server enforces role separation on execution.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function FrontPage() {
  const [copied, setCopied] = useState(false);

  async function handleCopySnippet() {
    try {
      await navigator.clipboard.writeText(SAMPLE_SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted frames.
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#0B1220] dark:bg-[#08101E] dark:text-slate-100">
      {/* Top Bar — strictly 3 zones */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-[#08101E]/95">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-6 lg:px-10">
          <Link to="/" className="shrink-0 whitespace-nowrap" aria-label="SmartPay Home">
            <SmartPayLogo size="sm" variant="light" />
          </Link>

          <nav className="hidden items-center gap-8 md:flex" aria-label="Primary sections">
            <a href="#capabilities" className="whitespace-nowrap text-[13px] font-medium text-slate-600 transition hover:text-[#0B1220] dark:text-slate-300 dark:hover:text-white">
              Capabilities
            </a>
            <a href="#architecture" className="whitespace-nowrap text-[13px] font-medium text-slate-600 transition hover:text-[#0B1220] dark:text-slate-300 dark:hover:text-white">
              Architecture
            </a>
            <a href="#governance" className="whitespace-nowrap text-[13px] font-medium text-slate-600 transition hover:text-[#0B1220] dark:text-slate-300 dark:hover:text-white">
              Workspaces
            </a>
            <a href="#developers" className="whitespace-nowrap text-[13px] font-medium text-slate-600 transition hover:text-[#0B1220] dark:text-slate-300 dark:hover:text-white">
              Developers
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-3">
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
            <Link
              to="/login"
              className="hidden whitespace-nowrap px-2.5 text-[13px] font-semibold text-slate-700 transition hover:text-[#0B1220] sm:inline-block dark:text-slate-200 dark:hover:text-white"
            >
              Sign In
            </Link>
            <Link
              to="/signup"
              className="inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[5px] bg-[#059669] px-4 text-[13px] font-semibold text-white transition hover:bg-[#047857]"
            >
              Create Account
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Asymmetric Editorial Hero */}
        <section className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-[#08101E]">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 py-16 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16 lg:px-10 lg:py-20">
            <div>
              <SmartPayLogo size="lg" layout="stacked" variant="light" showTagline />

              <h1 className="mt-10 font-['Plus_Jakarta_Sans',sans-serif] text-[clamp(2.35rem,4.1vw,3.55rem)] font-bold leading-[1.07] tracking-[-0.032em] text-[#0B1220] dark:text-white">
                Precision payment infrastructure with an audit-ready ledger.
              </h1>

              <p className="mt-6 max-w-xl text-[16px] leading-[1.65] text-slate-600 dark:text-slate-300">
                SmartPay unifies multi-rail payment acceptance, deterministic risk scoring,
                double-entry accounting, and dual-control approvals inside one structured console
                for merchants and platform operators.
              </p>

              <div className="mt-9 flex flex-wrap items-center gap-4">
                <Link
                  to="/signup"
                  className="inline-flex h-11 items-center gap-2 rounded-[5px] bg-[#059669] px-6 text-[14px] font-semibold text-white transition hover:bg-[#047857]"
                >
                  <span>Open Merchant Account</span>
                  <ArrowRight size={15} />
                </Link>
                <Link
                  to="/demo"
                  className="inline-flex h-11 items-center rounded-[5px] border border-slate-300 bg-white px-5 text-[14px] font-semibold text-[#0B1220] transition hover:border-[#0B1220] dark:border-slate-700 dark:bg-transparent dark:text-slate-100 dark:hover:border-slate-400"
                >
                  Explore Merchant Demo
                </Link>
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-slate-500 dark:text-slate-400">
                <Link to="/admin" className="underline decoration-slate-300 underline-offset-4 transition hover:text-[#0B1220] dark:decoration-slate-600 dark:hover:text-white">
                  Platform Admin Console
                </Link>
                <Link to="/admin-demo" className="underline decoration-slate-300 underline-offset-4 transition hover:text-[#0B1220] dark:decoration-slate-600 dark:hover:text-white">
                  Admin Demo
                </Link>
                <Link to="/checkout/demo" className="underline decoration-slate-300 underline-offset-4 transition hover:text-[#0B1220] dark:decoration-slate-600 dark:hover:text-white">
                  Hosted Checkout Preview
                </Link>
              </div>
            </div>

            <div className="w-full">
              <ProductDossierPreview />
            </div>
          </div>
        </section>

        {/* Institutional Capability Index — crisp hairline grid */}
        <section id="capabilities" className="border-b border-slate-200 bg-[#F7F8FA] dark:border-slate-800 dark:bg-[#0A1322]">
          <div className="mx-auto max-w-7xl px-6 py-20 lg:px-10">
            <div className="max-w-2xl">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Core Capabilities
              </div>
              <h2 className="mt-3 font-['Plus_Jakarta_Sans',sans-serif] text-[clamp(1.75rem,3vw,2.4rem)] font-bold leading-[1.15] tracking-[-0.025em] text-[#0B1220] dark:text-white">
                Built around financial correctness, not dashboard decoration.
              </h2>
            </div>

            <div className="mt-14 grid grid-cols-1 border-t border-l border-slate-200 md:grid-cols-2 dark:border-slate-800">
              {CAPABILITIES.map((cap) => (
                <article
                  key={cap.number}
                  className="border-r border-b border-slate-200 bg-white p-8 lg:p-10 dark:border-slate-800 dark:bg-[#0D1829]"
                >
                  <div className="font-mono text-[12px] font-semibold tracking-[0.08em] text-[#059669] dark:text-emerald-400">
                    {cap.number}
                  </div>
                  <h3 className="mt-4 font-['Plus_Jakarta_Sans',sans-serif] text-[20px] font-bold tracking-[-0.02em] text-[#0B1220] dark:text-white">
                    {cap.title}
                  </h3>
                  <p className="mt-3 text-[14.5px] leading-[1.65] text-slate-600 dark:text-slate-300">
                    {cap.summary}
                  </p>
                  <ul className="mt-6 space-y-2 border-t border-slate-100 pt-5 text-[13px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
                    {cap.details.map((detail) => (
                      <li key={detail} className="flex items-center gap-2.5">
                        <span className="h-1 w-1 shrink-0 bg-[#059669] dark:bg-emerald-400" aria-hidden="true" />
                        <span>{detail}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Architecture Flow Strip */}
        <section id="architecture" className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-[#08101E]">
          <div className="mx-auto max-w-7xl px-6 py-20 lg:px-10">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div className="max-w-xl">
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  Transaction Lifecycle
                </div>
                <h2 className="mt-3 font-['Plus_Jakarta_Sans',sans-serif] text-[clamp(1.65rem,2.6vw,2.2rem)] font-bold leading-[1.15] tracking-[-0.025em] text-[#0B1220] dark:text-white">
                  One deterministic path from request to reconciliation.
                </h2>
              </div>
              <p className="max-w-sm text-[13.5px] text-slate-500 dark:text-slate-400">
                No silent retries, no duplicate charges, and no unbalanced ledger postings.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 border border-slate-200 md:grid-cols-5 dark:border-slate-800">
              {PIPELINE_STEPS.map((step, idx) => (
                <div
                  key={step.index}
                  className={`p-6 ${
                    idx < PIPELINE_STEPS.length - 1
                      ? "border-b border-slate-200 md:border-r md:border-b-0 dark:border-slate-800"
                      : ""
                  }`}
                >
                  <div className="font-mono text-[11px] font-semibold text-slate-400">
                    STAGE 0{step.index}
                  </div>
                  <div className="mt-3 font-['Plus_Jakarta_Sans',sans-serif] text-[15px] font-bold text-[#0B1220] dark:text-white">
                    {step.title}
                  </div>
                  <div className="mt-1.5 text-[13px] text-slate-500 dark:text-slate-400">
                    {step.note}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Dual Workspace Structure — Merchant vs Platform Admin */}
        <section id="governance" className="border-b border-slate-200 bg-[#F7F8FA] dark:border-slate-800 dark:bg-[#0A1322]">
          <div className="mx-auto max-w-7xl px-6 py-20 lg:px-10">
            <div className="max-w-2xl">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Structured Workspaces
              </div>
              <h2 className="mt-3 font-['Plus_Jakarta_Sans',sans-serif] text-[clamp(1.75rem,3vw,2.35rem)] font-bold leading-[1.15] tracking-[-0.025em] text-[#0B1220] dark:text-white">
                Two isolated control planes, organized by domain.
              </h2>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-2">
              {/* Merchant Panel */}
              <div className="flex flex-col border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
                <div className="border-b border-slate-200 px-8 py-6 dark:border-slate-800">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#059669] dark:text-emerald-400">
                    Merchant Portal
                  </div>
                  <h3 className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-[22px] font-bold tracking-[-0.02em] text-[#0B1220] dark:text-white">
                    Daily payments, treasury &amp; team operations
                  </h3>
                </div>
                <div className="flex-1 divide-y divide-slate-100 px-8 dark:divide-slate-800">
                  {MERCHANT_DOMAINS.map((row) => (
                    <div key={row.group} className="grid grid-cols-[150px_1fr] gap-4 py-4 text-[13px]">
                      <span className="font-semibold text-[#0B1220] dark:text-slate-100">{row.group}</span>
                      <span className="text-slate-500 dark:text-slate-400">{row.items}</span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 bg-[#F7F8FA] px-8 py-5 dark:border-slate-800 dark:bg-[#0A1322]">
                  <Link
                    to="/login"
                    className="inline-flex h-10 items-center gap-2 rounded-[5px] bg-[#0B1220] px-5 text-[13px] font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                  >
                    Sign in to Merchant Portal
                    <ArrowRight size={14} />
                  </Link>
                  <Link
                    to="/demo"
                    className="text-[13px] font-semibold text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-[#0B1220] dark:text-slate-300 dark:decoration-slate-600 dark:hover:text-white"
                  >
                    Launch Demo
                  </Link>
                </div>
              </div>

              {/* Admin Panel */}
              <div className="flex flex-col border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
                <div className="border-b border-slate-200 px-8 py-6 dark:border-slate-800">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cyan-400">
                    Platform Admin Console
                  </div>
                  <h3 className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-[22px] font-bold tracking-[-0.02em] text-[#0B1220] dark:text-white">
                    Onboarding, compliance &amp; system oversight
                  </h3>
                </div>
                <div className="flex-1 divide-y divide-slate-100 px-8 dark:divide-slate-800">
                  {ADMIN_DOMAINS.map((row) => (
                    <div key={row.group} className="grid grid-cols-[150px_1fr] gap-4 py-4 text-[13px]">
                      <span className="font-semibold text-[#0B1220] dark:text-slate-100">{row.group}</span>
                      <span className="text-slate-500 dark:text-slate-400">{row.items}</span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 bg-[#F7F8FA] px-8 py-5 dark:border-slate-800 dark:bg-[#0A1322]">
                  <Link
                    to="/admin"
                    className="inline-flex h-10 items-center gap-2 rounded-[5px] border border-slate-300 bg-white px-5 text-[13px] font-semibold text-[#0B1220] transition hover:border-[#0B1220] dark:border-slate-700 dark:bg-transparent dark:text-white dark:hover:border-slate-400"
                  >
                    Open Admin Console
                    <ArrowRight size={14} />
                  </Link>
                  <Link
                    to="/admin-demo"
                    className="text-[13px] font-semibold text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-[#0B1220] dark:text-slate-300 dark:decoration-slate-600 dark:hover:text-white"
                  >
                    Launch Admin Demo
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Quiet Developer Strip */}
        <section id="developers" className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-[#08101E]">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 py-20 lg:grid-cols-[0.9fr_1.1fr] lg:px-10">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Developer Contract
              </div>
              <h2 className="mt-3 font-['Plus_Jakarta_Sans',sans-serif] text-[clamp(1.65rem,2.6vw,2.15rem)] font-bold leading-[1.15] tracking-[-0.025em] text-[#0B1220] dark:text-white">
                Clean TypeScript SDK, scoped credentials, signed webhooks.
              </h2>
              <p className="mt-4 text-[14.5px] leading-[1.65] text-slate-600 dark:text-slate-300">
                Every mutating endpoint validates CSRF and idempotency keys server-side. Rotate
                API keys without downtime and inspect delivery attempts directly in the console.
              </p>
              <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[13px] font-medium text-slate-600 dark:text-slate-400">
                <span>HMAC-SHA256 Signatures</span>
                <span>OpenAPI 3.0 Spec</span>
                <span>Granular Role Scopes</span>
              </div>
            </div>

            <div className="border border-slate-200 bg-[#0B1220] text-slate-100 dark:border-slate-700">
              <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
                <span className="font-mono text-[11px] text-slate-400">create-payment.ts</span>
                <button
                  type="button"
                  onClick={() => void handleCopySnippet()}
                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-300 transition hover:text-white"
                >
                  {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.7] text-slate-200">
                <code>{SAMPLE_SNIPPET}</code>
              </pre>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="bg-[#F7F8FA] dark:bg-[#0A1322]">
        <div className="mx-auto max-w-7xl px-6 py-14 lg:px-10">
          <div className="grid grid-cols-1 gap-10 border-b border-slate-200 pb-12 md:grid-cols-[1.4fr_1fr_1fr_1fr] dark:border-slate-800">
            <div>
              <SmartPayLogo size="md" layout="stacked" variant="light" showTagline />
              <p className="mt-5 max-w-xs text-[13px] leading-[1.6] text-slate-500 dark:text-slate-400">
                Unified payment acceptance, atomic accounting, fraud controls, and operational
                governance built for high-trust teams.
              </p>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                Merchant Workspace
              </div>
              <ul className="mt-4 space-y-2.5 text-[13px] text-slate-600 dark:text-slate-300">
                <li><Link to="/login" className="hover:text-[#0B1220] dark:hover:text-white">Sign In</Link></li>
                <li><Link to="/signup" className="hover:text-[#0B1220] dark:hover:text-white">Create Account</Link></li>
                <li><Link to="/demo" className="hover:text-[#0B1220] dark:hover:text-white">Interactive Merchant Demo</Link></li>
                <li><Link to="/checkout/demo" className="hover:text-[#0B1220] dark:hover:text-white">Hosted Checkout Preview</Link></li>
              </ul>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                Administration
              </div>
              <ul className="mt-4 space-y-2.5 text-[13px] text-slate-600 dark:text-slate-300">
                <li><Link to="/admin" className="hover:text-[#0B1220] dark:hover:text-white">Platform Admin Console</Link></li>
                <li><Link to="/admin-demo" className="hover:text-[#0B1220] dark:hover:text-white">Interactive Admin Demo</Link></li>
                <li><Link to="/forgot-password" className="hover:text-[#0B1220] dark:hover:text-white">Password Recovery</Link></li>
              </ul>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                Architecture
              </div>
              <ul className="mt-4 space-y-2.5 text-[13px] text-slate-600 dark:text-slate-300">
                <li><a href="#capabilities" className="hover:text-[#0B1220] dark:hover:text-white">Core Capabilities</a></li>
                <li><a href="#architecture" className="hover:text-[#0B1220] dark:hover:text-white">Transaction Lifecycle</a></li>
                <li><a href="#governance" className="hover:text-[#0B1220] dark:hover:text-white">Control Planes</a></li>
                <li><a href="#developers" className="hover:text-[#0B1220] dark:hover:text-white">Developer Contract</a></li>
              </ul>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 pt-7 text-[12px] text-slate-500 sm:flex-row sm:items-center dark:text-slate-400">
            <span>© {new Date().getFullYear()} SmartPay. All rights reserved.</span>
            <span>Seamless Payments, Smarter Control · Double-Entry Ledger · RBAC</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
