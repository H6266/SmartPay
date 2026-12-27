import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Code2,
  CreditCard,
  Eye,
  EyeOff,
  Landmark,
  LayoutDashboard,
  Menu,
  ReceiptText,
  RotateCcw,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import {
  HierarchicalNav,
  findActivePathLabel,
  type NavGroupDefinition,
} from "./components/layout/HierarchicalNav";
import { ThemeToggleButton } from "./theme-context";
import { submitSignupDemoRequest, useSignupDemoRequests } from "./signup-demo-state";

type DemoTableData = { columns: string[]; rows: string[][] };

const merchantDemoGroups: NavGroupDefinition[] = [
  { id: "", label: "Overview", icon: LayoutDashboard },
  {
    id: "payments-group",
    label: "Payments",
    icon: CreditCard,
    children: [
      { id: "transactions", label: "Transactions" },
      { id: "accept-payments", label: "Accept Payments" },
      { id: "refunds", label: "Refunds" },
      { id: "disputes", label: "Disputes & Chargebacks" },
      { id: "routing", label: "Payment Methods & Routing" },
    ],
  },
  {
    id: "treasury-group",
    label: "Treasury & Ledger",
    icon: Landmark,
    children: [
      { id: "accounts", label: "Accounts & Balances" },
      { id: "ledger", label: "Double-Entry Journal" },
      { id: "transfers", label: "Transfers & Payouts" },
      { id: "settlements", label: "Settlements" },
      { id: "reconciliation", label: "Reconciliation" },
      { id: "international", label: "International & FX" },
    ],
  },
  {
    id: "billing-group",
    label: "Billing & Customers",
    icon: ReceiptText,
    children: [
      { id: "customers", label: "Customers" },
      { id: "invoices", label: "Invoices" },
      { id: "subscriptions", label: "Subscriptions & Recurring" },
      { id: "tax-receipts", label: "Tax & Receipts" },
    ],
  },
  {
    id: "risk-group",
    label: "Risk & Governance",
    icon: ShieldCheck,
    children: [
      { id: "risk", label: "Risk & Fraud Engine" },
      { id: "approvals", label: "Approval Workflows" },
      { id: "team", label: "Team & Roles" },
      { id: "security", label: "Sign-in & Audit Activity" },
    ],
  },
  {
    id: "developers-group",
    label: "Developers",
    icon: Code2,
    children: [
      { id: "developer", label: "Developer Overview" },
      { id: "api-keys", label: "API Keys" },
      { id: "webhooks", label: "Webhooks & Deliveries" },
    ],
  },
  {
    id: "settings-group",
    label: "Settings",
    icon: Settings,
    children: [
      { id: "signup", label: "Request Access" },
      { id: "business-profile", label: "Business Profile & KYB" },
      { id: "settings", label: "Refund & Risk Policies" },
    ],
  },
];

const initialDemoData: Record<string, DemoTableData> = {
  transactions: {
    columns: ["Reference", "Method", "Amount", "Status", "Date"],
    rows: [
      ["txn_sp_00104", "Card · Visa", "USD 1,250.00", "Captured", "Today"],
      ["txn_sp_00103", "Mobile Money", "USD 340.50", "Pending", "Today"],
      ["txn_sp_00102", "Bank Transfer", "USD 2,100.00", "Captured", "Yesterday"],
      ["txn_sp_00101", "Card · Mastercard", "USD 210.00", "Failed", "Yesterday"],
    ],
  },
  "accept-payments": {
    columns: ["Link", "Title", "Amount", "Status"],
    rows: [
      ["/pay/sp-advisory", "Advisory Retainer", "USD 1,250.00", "Active"],
      ["/pay/sp-onboarding", "Annual License", "USD 480.00", "Active"],
    ],
  },
  refunds: {
    columns: ["Reference", "Original Txn", "Amount", "Status", "Date"],
    rows: [
      ["ref_sp_001", "txn_sp_00089", "USD 120.00", "Completed", "Today"],
      ["ref_sp_002", "txn_sp_00095", "USD 45.50", "Processing", "Yesterday"],
    ],
  },
  disputes: {
    columns: ["Case", "Amount", "Reason", "Status"],
    rows: [
      ["cb_sp_001", "USD 275.00", "Product not received", "Needs review"],
      ["cb_sp_002", "USD 85.00", "Duplicate charge", "Submitted"],
    ],
  },
  routing: {
    columns: ["Rail", "Primary Processor", "Failover", "Status"],
    rows: [
      ["Card (Visa / MC)", "Primary Acquirer", "Secondary Card Rail", "Enabled"],
      ["Mobile Money", "Regional MoMo Hub", "Bank Transfer", "Enabled"],
      ["Bank Transfer", "Instant ACH / SEPA", "Manual Review", "Enabled"],
    ],
  },
  accounts: {
    columns: ["Currency", "Available", "Pending", "Reserved"],
    rows: [
      ["USD", "USD 48,920.50", "USD 3,410.00", "USD 1,200.00"],
      ["EUR", "EUR 12,480.00", "EUR 640.00", "EUR 0.00"],
      ["GHS", "GHS 64,200.00", "GHS 4,150.00", "GHS 800.00"],
    ],
  },
  ledger: {
    columns: ["Journal Ref", "Account", "Debit", "Credit"],
    rows: [
      ["jrn_0418", "Processor Clearing (USD)", "1,250.00", "—"],
      ["jrn_0418", "Merchant Available Balance", "—", "1,218.75"],
      ["jrn_0418", "Processing Fee Revenue", "—", "31.25"],
    ],
  },
  transfers: {
    columns: ["Reference", "Destination", "Amount", "Status"],
    rows: [
      ["trf_sp_001", "Corporate Treasury · ••4812", "USD 12,500.00", "Completed"],
      ["trf_sp_002", "Operating Account · ••1104", "USD 3,200.00", "Pending"],
    ],
  },
  settlements: {
    columns: ["Batch", "Currency", "Net Amount", "Status"],
    rows: [
      ["set_sp_2026_12", "USD", "USD 18,400.00", "Settled"],
      ["set_sp_2026_13", "USD", "USD 6,200.00", "Open"],
    ],
  },
  reconciliation: {
    columns: ["Transaction", "Expected", "Ledger Record", "Result"],
    rows: [
      ["txn_sp_00104", "Captured · USD 1,250.00", "Captured · USD 1,250.00", "Matched"],
      ["txn_sp_00103", "Captured · USD 340.50", "Pending · USD 340.50", "Review"],
    ],
  },
  international: {
    columns: ["Corridor", "Indicative Rail", "Settlement Cycle", "Status"],
    rows: [
      ["USD → EUR", "SEPA Instant", "T+1", "Configured"],
      ["USD → GHS", "Mobile Money / Bank", "T+1", "Configured"],
    ],
  },
  customers: {
    columns: ["Customer", "Email", "Lifetime Volume", "Status"],
    rows: [
      ["Nordic Trade Ltd", "finance@nordic-trade.example", "USD 24,500.00", "Verified"],
      ["Fieldnote Studio", "billing@fieldnote.example", "USD 6,120.00", "Verified"],
    ],
  },
  invoices: {
    columns: ["Invoice", "Customer", "Amount", "Status"],
    rows: [
      ["INV-2026-0841", "Nordic Trade Ltd", "USD 1,250.00", "Open"],
      ["INV-2026-0839", "Fieldnote Studio", "USD 480.00", "Paid"],
    ],
  },
  subscriptions: {
    columns: ["Plan", "Interval", "Subscribers", "Status"],
    rows: [
      ["Enterprise Treasury", "Monthly", "14", "Active"],
      ["Standard Billing", "Annual", "32", "Active"],
    ],
  },
  "tax-receipts": {
    columns: ["Preset", "Region", "Rate", "Applied To"],
    rows: [
      ["Standard VAT", "EU / UK", "20.0%", "Invoices & Links"],
      ["Sales Tax Exempt", "US B2B", "0.0%", "Verified Entities"],
    ],
  },
  risk: {
    columns: ["Rule", "Threshold", "Action", "Status"],
    rows: [
      ["High-value capture check", "> USD 5,000", "Review", "Active"],
      ["Velocity spike guard", "> 5 attempts / 10m", "Block", "Active"],
    ],
  },
  approvals: {
    columns: ["Request", "Requested By", "Amount", "Status"],
    rows: [
      ["Treasury payout ••4812", "Claire Okafor (Finance)", "USD 24,500.00", "Pending"],
      ["Policy update: refund window", "David Mensah (Admin)", "—", "Approved"],
    ],
  },
  team: {
    columns: ["Member", "Email", "Role", "Status"],
    rows: [
      ["Claire Okafor", "claire@example.test", "Finance", "Active"],
      ["David Mensah", "david@example.test", "Admin", "Active"],
      ["Sam Rivera", "sam@example.test", "Developer", "Active"],
    ],
  },
  security: {
    columns: ["Event", "Method", "Outcome", "Time"],
    rows: [
      ["Portal sign-in", "Passkey / WebAuthn", "Success", "Today, 09:14"],
      ["API key rotated", "Admin Console", "Success", "Yesterday"],
    ],
  },
  "api-keys": {
    columns: ["Key Name", "Prefix", "Scopes", "Status"],
    rows: [["Checkout Server", "sp_demo_••••94a1", "payments:write, refunds:read", "Active in demo"]],
  },
  webhooks: {
    columns: ["Endpoint", "Event", "Result", "Date"],
    rows: [
      ["https://hooks.merchant.example/sp", "payment.captured", "Delivered", "Today"],
      ["https://hooks.merchant.example/sp", "refund.completed", "Failed", "Yesterday"],
    ],
  },
  "business-profile": {
    columns: ["Field", "Recorded Value", "Verification"],
    rows: [
      ["Legal Entity", "Northstar Goods Ltd", "Approved"],
      ["Jurisdiction", "United States / Ghana", "Verified"],
      ["KYB Tier", "Full Commercial", "Active"],
    ],
  },
  settings: {
    columns: ["Policy", "Value", "Scope"],
    rows: [
      ["Partial refunds", "Allowed", "All rails"],
      ["Refund window", "30 days", "Default"],
      ["Dual-control threshold", "USD 10,000", "Payouts"],
    ],
  },
};

const demoActions: Record<string, { column: number; target: string; label: string; from: string[] }> = {
  transactions: { column: 3, target: "Captured", label: "Capture", from: ["Pending"] },
  refunds: { column: 3, target: "Completed", label: "Complete", from: ["Processing"] },
  disputes: { column: 3, target: "Submitted", label: "Submit response", from: ["Needs review"] },
  transfers: { column: 3, target: "Completed", label: "Approve", from: ["Pending"] },
  settlements: { column: 3, target: "Settled", label: "Settle batch", from: ["Open"] },
  reconciliation: { column: 3, target: "Matched", label: "Mark matched", from: ["Review"] },
  invoices: { column: 3, target: "Paid", label: "Mark paid", from: ["Open"] },
  approvals: { column: 3, target: "Approved", label: "Approve", from: ["Pending"] },
  "api-keys": { column: 3, target: "Revoked", label: "Revoke", from: ["Active in demo"] },
  webhooks: { column: 2, target: "Delivered", label: "Retry", from: ["Failed", "Pending"] },
};

function copyDemoData(): Record<string, DemoTableData> {
  return Object.fromEntries(
    Object.entries(initialDemoData).map(([page, data]) => [
      page,
      { columns: [...data.columns], rows: data.rows.map((row) => [...row]) },
    ])
  );
}

function makeSampleRow(page: string, count: number): string[] | undefined {
  const s = String(count).padStart(3, "0");
  switch (page) {
    case "transactions":
      return [`txn_sp_${s}`, "Card · Visa", "USD 420.00", "Pending", "Just now"];
    case "refunds":
      return [`ref_sp_${s}`, "txn_sp_00104", "USD 42.00", "Processing", "Just now"];
    case "transfers":
      return [`trf_sp_${s}`, "Operating Account", "USD 950.00", "Pending"];
    case "settlements":
      return [`set_sp_2026_${s}`, "USD", "USD 1,240.00", "Open"];
    case "reconciliation":
      return [`txn_sp_${s}`, "Captured · USD 420.00", "Pending · USD 420.00", "Review"];
    case "disputes":
      return [`cb_sp_${s}`, "USD 120.00", "Unrecognized charge", "Needs review"];
    case "invoices":
      return [`INV-2026-${s}`, "Sample Client", "USD 680.00", "Open"];
    case "approvals":
      return [`Payout batch #${s}`, "Finance Analyst", "USD 14,000.00", "Pending"];
    case "api-keys":
      return [`Integration ${count}`, `sp_demo_••••${s}f`, "payments:read", "Active in demo"];
    case "webhooks":
      return ["https://hooks.merchant.example/sp", "payment.authorized", "Pending", "Just now"];
    default:
      return undefined;
  }
}

function DemoDataTable({
  page,
  data,
  onAddSample,
  onAction,
}: {
  page: string;
  data: DemoTableData;
  onAddSample: () => void;
  onAction: (rowId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const filteredRows = useMemo(
    () =>
      data.rows.filter((row) =>
        row.some((cell) => cell.toLowerCase().includes(search.toLowerCase()))
      ),
    [data.rows, search]
  );
  const action = demoActions[page];
  const canAdd = Boolean(makeSampleRow(page, data.rows.length + 1));

  return (
    <div className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter records..."
          className="h-9 w-full max-w-xs rounded-[5px] border border-slate-200 bg-[#F7F8FA] px-3 text-[13px] text-[#0B1220] outline-none transition focus:border-[#059669] dark:border-slate-700 dark:bg-[#0A1322] dark:text-slate-100"
        />
        {canAdd && (
          <button
            type="button"
            onClick={onAddSample}
            className="inline-flex h-9 items-center rounded-[5px] bg-[#0B1220] px-3.5 text-[12px] font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            Add sample record
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-slate-200 bg-[#F7F8FA] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:bg-[#0A1322] dark:text-slate-400">
              {data.columns.map((col) => (
                <th key={col} className="whitespace-nowrap px-5 py-2.5">
                  {col}
                </th>
              ))}
              {action && <th className="whitespace-nowrap px-5 py-2.5 text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={data.columns.length + (action ? 1 : 0)} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                  No matching sample records found.
                </td>
              </tr>
            ) : (
              filteredRows.map((row, idx) => {
                const status = action ? row[action.column] : "";
                const actionable = Boolean(action && action.from.includes(status));
                return (
                  <tr key={`${row[0]}-${idx}`} className="transition hover:bg-[#F7F8FA] dark:hover:bg-white/[0.02]">
                    {row.map((cell, cellIdx) => (
                      <td
                        key={`${cell}-${cellIdx}`}
                        className={`whitespace-nowrap px-5 py-3 ${
                          cellIdx === 0 || cell.includes("USD") || cell.includes("EUR") || cell.includes("GHS") || /^\d[\d,.]+$/.test(cell)
                            ? "font-mono text-[12px] tabular-nums text-[#0B1220] dark:text-slate-100"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                    {action && (
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        {actionable ? (
                          <button
                            type="button"
                            onClick={() => onAction(row[0])}
                            className="text-[12px] font-semibold text-[#059669] hover:underline dark:text-emerald-400"
                          >
                            {action.label}
                          </button>
                        ) : (
                          <span className="text-[11.5px] text-slate-400">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SignupProgressView() {
  const requests = useSignupDemoRequests();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [merchant, setMerchant] = useState("Northstar Goods");
  const [message, setMessage] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !merchant.trim()) {
      setMessage("Complete all fields to submit a sample access request.");
      return;
    }
    try {
      const created = submitSignupDemoRequest({
        name: name.trim(),
        email: email.trim(),
        merchant: merchant.trim(),
      });
      setMessage(`Sample access request ${created.id} submitted. Review it inside Admin Demo → Merchants & Onboarding.`);
      setName("");
      setEmail("");
      setMerchant("Northstar Goods");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not submit demo request.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSubmit}
          className="space-y-4 border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0D1829]"
        >
          <div>
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-[16px] font-bold text-[#0B1220] dark:text-white">
              Submit a sample access request
            </h2>
            <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
              Requests stay inside this browser and appear live in the Admin Demo queue.
            </p>
          </div>
          {message && (
            <div className="border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-[12.5px] text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              {message}
            </div>
          )}
          <div className="space-y-3">
            <label className="block text-[12px] font-semibold text-slate-700 dark:text-slate-300">
              Full name
              <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 h-10 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-[#0A1322]" />
            </label>
            <label className="block text-[12px] font-semibold text-slate-700 dark:text-slate-300">
              Work email
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 h-10 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-[#0A1322]" />
            </label>
            <label className="block text-[12px] font-semibold text-slate-700 dark:text-slate-300">
              Merchant organization
              <select value={merchant} onChange={(e) => setMerchant(e.target.value)} className="mt-1 h-10 w-full rounded-[5px] border border-slate-200 bg-white px-3 text-[13px] dark:border-slate-700 dark:bg-[#0A1322]">
                <option value="Northstar Goods">Northstar Goods</option>
                <option value="Fieldnote Studio">Fieldnote Studio</option>
              </select>
            </label>
          </div>
          <button type="submit" className="inline-flex h-10 items-center rounded-[5px] bg-[#059669] px-5 text-[13px] font-semibold text-white hover:bg-[#047857]">
            Submit request
          </button>
        </form>

        <div className="border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0D1829]">
          <div className="flex items-center justify-between">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-[16px] font-bold text-[#0B1220] dark:text-white">
              Request progress
            </h2>
            <Link to="/admin-demo" className="text-[12px] font-semibold text-[#059669] hover:underline dark:text-emerald-400">
              Open Admin Demo →
            </Link>
          </div>
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {requests.length === 0 ? (
              <p className="py-6 text-[13px] text-slate-500 dark:text-slate-400">
                No demo access requests submitted in this browser yet.
              </p>
            ) : (
              requests.map((req) => (
                <div key={req.id} className="flex items-center justify-between py-3 text-[13px]">
                  <div>
                    <div className="font-semibold text-[#0B1220] dark:text-white">{req.name} · {req.merchant}</div>
                    <div className="text-[12px] text-slate-500 dark:text-slate-400">{req.email} · {req.role}</div>
                  </div>
                  <span className="font-mono text-[11px] uppercase text-slate-500 dark:text-slate-400">{req.status}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DemoPortal() {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [demoData, setDemoData] = useState<Record<string, DemoTableData>>(copyDemoData);
  const [notice, setNotice] = useState<string | null>(null);
  const [demoBalanceHidden, setDemoBalanceHidden] = useState(false);
  const [demoCurrency, setDemoCurrency] = useState<"USD" | "EUR" | "GHS" | "GBP">("USD");
  const demoBalances: Record<"USD" | "EUR" | "GHS" | "GBP", string> = {
    USD: "48,250.00",
    EUR: "19,840.50",
    GHS: "162,400.00",
    GBP: "12,310.75",
  };

  const page = location.pathname.replace(/^\/demo\/?/, "").split("/")[0] ?? "";
  const breadcrumb = findActivePathLabel(merchantDemoGroups, page);
  const tableData = demoData[page];

  function handleAddSample() {
    if (!tableData) return;
    const row = makeSampleRow(page, tableData.rows.length + 1);
    if (!row) return;
    setDemoData((prev) => ({
      ...prev,
      [page]: { ...prev[page], rows: [row, ...prev[page].rows] },
    }));
    setNotice(`Added sample record ${row[0]}.`);
  }

  function handleRowAction(rowId: string) {
    const action = demoActions[page];
    if (!action || !tableData) return;
    setDemoData((prev) => ({
      ...prev,
      [page]: {
        ...prev[page],
        rows: prev[page].rows.map((row) =>
          row[0] === rowId
            ? row.map((cell, idx) => (idx === action.column ? action.target : cell))
            : row
        ),
      },
    }));
    setNotice(`Updated ${rowId} to ${action.target} (browser demo only).`);
  }

  function handleReset() {
    setDemoData(copyDemoData());
    setNotice("Demo dataset reset to initial state.");
  }

  return (
    <div className="portal-shell">
      {mobileOpen && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="SmartPay Merchant Demo">
        <div className="sidebar-brand">
          <Link to="/" onClick={() => setMobileOpen(false)}>
            <SmartPayLogo size="sm" variant="dark" />
          </Link>
          <button className="mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="merchant-switcher-wrap">
          <div className="merchant-switcher">
            <span className="merchant-avatar" aria-hidden="true">N</span>
            <span className="merchant-switcher-text">
              <strong>Northstar Goods</strong>
              <small>Interactive merchant demo</small>
            </span>
          </div>
        </div>

        <HierarchicalNav
          groups={merchantDemoGroups}
          activeId={page}
          ariaLabel="Merchant demo navigation"
          defaultExpandedIds={["payments-group", "treasury-group"]}
          onSelect={(item) => {
            navigate(item.id ? `/demo/${item.id}` : "/demo");
            setMobileOpen(false);
            setNotice(null);
          }}
        />

        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <div className="space-y-1 px-1">
            <Link
              to="/login"
              className="flex h-9 items-center gap-2 rounded-[6px] px-2.5 text-[12.5px] font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
            >
              <ArrowLeft size={14} />
              <span>Sign in to live portal</span>
            </Link>
            <Link
              to="/admin-demo"
              className="flex h-9 items-center gap-2 rounded-[6px] px-2.5 text-[12.5px] font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
            >
              <ShieldCheck size={14} />
              <span>Switch to Admin Demo</span>
            </Link>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="flex min-w-0 items-center gap-3">
            <button
              className="mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span className="hidden sm:inline">SmartPay Demo</span>
              {breadcrumb.groupLabel && (
                <>
                  <span className="breadcrumb-separator hidden sm:inline">/</span>
                  <span className="hidden md:inline">{breadcrumb.groupLabel}</span>
                </>
              )}
              <span className="breadcrumb-separator hidden sm:inline">/</span>
              <strong>{breadcrumb.itemLabel}</strong>
            </nav>
          </div>

          <div className="topbar-right">
            <span className="environment-label hidden lg:inline">Sample Data</span>
            <div className="flex h-8 shrink-0 items-center divide-x divide-slate-200 overflow-hidden rounded-[5px] border border-slate-200 bg-white dark:divide-slate-700/80 dark:border-slate-700 dark:bg-slate-900">
              <div className="flex h-full items-center gap-1.5 px-2">
                <Wallet size={13} className="text-[#059669] dark:text-emerald-400" strokeWidth={2} />
                <select
                  aria-label="Select demo wallet currency"
                  value={demoCurrency}
                  onChange={(e) => setDemoCurrency(e.target.value as "USD" | "EUR" | "GHS" | "GBP")}
                  className="bg-transparent font-mono text-[11px] font-semibold uppercase text-slate-500 outline-none dark:text-slate-400"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GHS">GHS</option>
                  <option value="GBP">GBP</option>
                </select>
                <span className="font-mono text-[12px] font-semibold tabular-nums text-[#0B1220] dark:text-slate-50">
                  {demoBalanceHidden ? "••••••" : demoBalances[demoCurrency]}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDemoBalanceHidden((v) => !v)}
                aria-label={demoBalanceHidden ? "Show sample balance" : "Hide sample balance"}
                title={demoBalanceHidden ? "Show balance" : "Hide balance"}
                className="flex h-full w-8 items-center justify-center text-slate-500 transition hover:bg-slate-50 hover:text-[#0B1220] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                {demoBalanceHidden ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
            </div>
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[5px] border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:border-[#0B1220] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          </div>
        </header>

        <div className="page-content">
          <div className="page-wrap space-y-6">
            <div className="flex flex-col justify-between gap-2 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
              <div>
                <div className="eyebrow">{breadcrumb.groupLabel || "Merchant Workspace"}</div>
                <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-[26px] font-bold tracking-[-0.025em] text-[#0B1220] dark:text-white">
                  {breadcrumb.itemLabel}
                </h1>
                <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
                  Interactive sandbox preview using local browser state. No live accounts or payments are affected.
                </p>
              </div>
              <Link
                to="/signup"
                className="inline-flex h-9 shrink-0 items-center rounded-[5px] bg-[#059669] px-4 text-[12.5px] font-semibold text-white transition hover:bg-[#047857]"
              >
                Create live account
              </Link>
            </div>

            {notice && (
              <div className="flex items-center gap-2 border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-[12.5px] text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300" role="status">
                <CheckCircle2 size={15} />
                <span>{notice}</span>
              </div>
            )}

            {page === "" && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 border-t border-l border-slate-200 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800">
                  {[
                    { label: "Available Balance (USD)", value: "48,920.50", note: "Ledger-backed total" },
                    { label: "Pending Settlement", value: "3,410.00", note: "Next batch T+1" },
                    { label: "Open Risk Reviews", value: "1", note: "Within rule threshold" },
                    { label: "Pending Approvals", value: "1", note: "Dual-control payout" },
                  ].map((kpi) => (
                    <div key={kpi.label} className="border-r border-b border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1829]">
                      <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
                      <div className="mt-2 font-mono text-[22px] font-semibold tabular-nums text-[#0B1220] dark:text-white">
                        {kpi.value}
                      </div>
                      <div className="mt-1 text-[11.5px] text-slate-500 dark:text-slate-400">{kpi.note}</div>
                    </div>
                  ))}
                </div>
                <DemoDataTable
                  page="transactions"
                  data={demoData.transactions}
                  onAddSample={handleAddSample}
                  onAction={handleRowAction}
                />
              </div>
            )}

            {page === "signup" && <SignupProgressView />}

            {page === "developer" && (
              <div className="grid gap-4 md:grid-cols-3">
                {[
                  { title: "API Keys", body: "Manage scoped credentials with rotation and single-view secrets.", target: "api-keys" },
                  { title: "Webhooks & Deliveries", body: "Inspect signed webhook delivery attempts and replay failures.", target: "webhooks" },
                  { title: "Hosted Checkout Preview", body: "Inspect the public customer checkout flow across enabled rails.", href: "/checkout/demo" },
                ].map((item) => (
                  <div key={item.title} className="flex flex-col justify-between border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0D1829]">
                    <div>
                      <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-[16px] font-bold text-[#0B1220] dark:text-white">
                        {item.title}
                      </h2>
                      <p className="mt-2 text-[13px] leading-[1.6] text-slate-500 dark:text-slate-400">
                        {item.body}
                      </p>
                    </div>
                    {item.href ? (
                      <Link to={item.href} className="mt-5 text-[12.5px] font-semibold text-[#059669] hover:underline dark:text-emerald-400">
                        Open preview →
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => navigate(`/demo/${item.target}`)}
                        className="mt-5 self-start text-[12.5px] font-semibold text-[#059669] hover:underline dark:text-emerald-400"
                      >
                        Open section →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {page !== "" && page !== "signup" && page !== "developer" && tableData && (
              <DemoDataTable
                page={page}
                data={tableData}
                onAddSample={handleAddSample}
                onAction={handleRowAction}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
