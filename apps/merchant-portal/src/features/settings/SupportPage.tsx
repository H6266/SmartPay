import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FileSpreadsheet,
  Headphones,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/ui/PageHeader";
import { usePortalSession } from "../../session-context";

const FAQ_ITEMS = [
  {
    q: "How do USD, GBP, and EUR global receiving accounts work?",
    a: "Your internal SmartPay USD, GBP, and EUR wallets are live immediately for invoicing, FX swaps, and ledger transfers. External ACH routing numbers, UK sort codes, and EU IBANs activate automatically once a banking-as-a-service partner (Bridge, Currencycloud, ClearBank, or Stripe Treasury) is configured on the server.",
  },
  {
    q: "How is FX conversion pricing calculated?",
    a: "Conversions display the exact reference rate and a transparent 0.50% spread fee before you confirm. Approved swaps post atomically to both source and target wallets with an immutable journal ID.",
  },
  {
    q: "What happens during live camera KYC verification?",
    a: "Your browser captures your ID scan and 3-second oval-guided selfie directly from your webcam, verifies lighting and resolution locally, and computes a SHA-256 fingerprint. Document numbers are encrypted with AES-256-GCM on submission. Connect Smile ID, Dojah, Persona, or Onfido for automated facial matching and government ID lookups.",
  },
  {
    q: "How do I dispute a chargeback or report a failed payout?",
    a: "Open Disputes & Chargebacks to submit evidence on active disputes, or open Transactions to locate the payment reference ID. Use the diagnostic summary builder below to copy a clean context block for your support team.",
  },
  {
    q: "Where do I create and copy API keys for another system?",
    a: "Go to Developers → API Keys (or open the Developer Portal at /developers) to generate scoped credentials from scratch. New secrets are displayed once for safe copying and stored hashed server-side.",
  },
];

export default function SupportPage() {
  const session = usePortalSession();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const [category, setCategory] = useState("Transfer or payout");
  const [referenceId, setReferenceId] = useState("");
  const [details, setDetails] = useState("");
  const [copied, setCopied] = useState(false);

  const merchant = session.memberships.find((m) => m.merchantId === session.selectedMerchantId);

  const summaryText = [
    `SmartPay Support Request`,
    `Merchant: ${merchant?.merchantName ?? "Unknown"} (${session.selectedMerchantId ?? "n/a"})`,
    `Environment: ${session.environment.toUpperCase()}`,
    `User: ${session.user.email}`,
    `Category: ${category}`,
    referenceId.trim() ? `Reference ID: ${referenceId.trim()}` : null,
    details.trim() ? `Summary: ${details.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Help & Support"
        title="Support center & diagnostics"
        description="Find answers about global accounts, FX, live KYC, and API integration, or copy a structured diagnostic summary for fast resolution."
      />

      {/* Quick help shortcuts */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          {
            title: "Disputes & Chargebacks",
            desc: "Review open claims and upload resolution evidence.",
            to: "/disputes",
            icon: ShieldAlert,
          },
          {
            title: "Live KYC Verification",
            desc: "Complete your 4-step camera check or check review status.",
            to: "/identity",
            icon: ShieldCheck,
          },
          {
            title: "Statements & Receipts",
            desc: "Export CSV or printable PDF ledger statements.",
            to: "/tax-receipts",
            icon: FileSpreadsheet,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.to}
              to={card.to}
              className="rounded-xl border border-slate-200 bg-white p-5 transition hover:border-emerald-500/60 dark:border-slate-800 dark:bg-slate-900"
            >
              <Icon className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {card.title}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{card.desc}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                Open <ArrowRight className="h-3 w-3" />
              </span>
            </Link>
          );
        })}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* FAQ Accordion */}
        <section className="rounded-xl border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Frequently asked questions
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIndex === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIndex(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-xs font-semibold text-slate-900 hover:bg-slate-50/70 dark:text-slate-100 dark:hover:bg-slate-800/40"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <p className="px-5 pb-4 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Honest Diagnostic Summary Builder */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Headphones className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Prepare diagnostic summary
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Copy a safe summary (no secrets or card numbers) to share with your internal ops team
            or external support desk.
          </p>

          <div className="mt-4 space-y-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Issue category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option>Transfer or payout</option>
                <option>FX conversion</option>
                <option>Global account setup</option>
                <option>Identity / KYC verification</option>
                <option>API key or webhook delivery</option>
                <option>Invoice or settlement mismatch</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Transaction / Invoice reference (optional)
              <input
                type="text"
                value={referenceId}
                onChange={(e) => setReferenceId(e.target.value)}
                placeholder="e.g. INV-2026-0001 or txn_..."
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Details
              <textarea
                rows={3}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Describe what happened and expected result…"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </label>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied summary to clipboard" : "Copy diagnostic summary"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
