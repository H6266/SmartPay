import { useState } from "react";
import {
  Activity,
  ArrowLeft,
  Building2,
  KeyRound,
  Menu,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import {
  HierarchicalNav,
  findActivePathLabel,
  type NavGroupDefinition,
} from "./components/layout/HierarchicalNav";
import { ThemeToggleButton } from "./theme-context";
import {
  decideSignupDemoRequest,
  resetSignupDemoRequests,
  useSignupDemoRequests,
} from "./signup-demo-state";

type AdminDemoView =
  | "overview"
  | "merchants"
  | "requests"
  | "kyb"
  | "suspensions"
  | "memberships"
  | "staff-mfa"
  | "api-keys"
  | "risk-escalations"
  | "settlement-batches"
  | "ledger-integrity"
  | "dispute-monitoring"
  | "audit"
  | "providers"
  | "job-queue"
  | "config";

type RequestStatus = "pending" | "approved" | "rejected";
type MemberStatus = "active" | "suspended";

const adminDemoGroups: NavGroupDefinition[] = [
  { id: "overview", label: "Control Overview", icon: Activity },
  {
    id: "onboarding-group",
    label: "Merchants & Onboarding",
    icon: Building2,
    children: [
      { id: "merchants", label: "All Merchants" },
      { id: "requests", label: "Access Requests Queue" },
      { id: "kyb", label: "KYB Verification Reviews" },
      { id: "suspensions", label: "Organization Suspensions" },
    ],
  },
  {
    id: "identity-group",
    label: "Access & Identity",
    icon: KeyRound,
    children: [
      { id: "memberships", label: "Merchant Memberships" },
      { id: "staff-mfa", label: "Staff Allowlist & MFA" },
      { id: "api-keys", label: "API Key Oversight" },
    ],
  },
  {
    id: "oversight-group",
    label: "Risk & Treasury Oversight",
    icon: ShieldAlert,
    children: [
      { id: "risk-escalations", label: "Global Risk Escalations" },
      { id: "settlement-batches", label: "Settlement Batches" },
      { id: "ledger-integrity", label: "Ledger Integrity Checks" },
      { id: "dispute-monitoring", label: "Dispute Monitoring" },
    ],
  },
  {
    id: "system-group",
    label: "System & Audit",
    icon: TerminalSquare,
    children: [
      { id: "audit", label: "Administrator Audit Log" },
      { id: "providers", label: "Provider Routing Health" },
      { id: "job-queue", label: "Webhooks & Job Queue" },
      { id: "config", label: "Platform Configuration" },
    ],
  },
];

const initialRequests = [
  { id: "req_sp_001", name: "Jordan Lee", email: "jordan@example.test", merchant: "Northstar Goods", status: "pending" as RequestStatus },
  { id: "req_sp_002", name: "Sam Rivera", email: "sam@example.test", merchant: "Fieldnote Studio", status: "pending" as RequestStatus },
];

const initialMemberships = [
  { id: "mem_sp_001", name: "Avery Chen", email: "avery@example.test", merchant: "Northstar Goods", role: "owner", status: "active" as MemberStatus },
  { id: "mem_sp_002", name: "Taylor Morgan", email: "taylor@example.test", merchant: "Fieldnote Studio", role: "finance", status: "active" as MemberStatus },
];

const initialMerchants = [
  { id: "mer_sp_001", name: "Northstar Goods", environment: "Production", kyb: "Approved", status: "active" as MemberStatus },
  { id: "mer_sp_002", name: "Fieldnote Studio", environment: "Sandbox", kyb: "Under Review", status: "active" as MemberStatus },
  { id: "mer_sp_003", name: "Juniper Supply", environment: "Production", kyb: "Approved", status: "suspended" as MemberStatus },
];

export default function AdminDemoPortal() {
  const [view, setView] = useState<AdminDemoView>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sampleRequests, setSampleRequests] = useState(initialRequests);
  const signupRequests = useSignupDemoRequests();
  const [memberships, setMemberships] = useState(initialMemberships);
  const [merchants, setMerchants] = useState(initialMerchants);
  const [audit, setAudit] = useState([
    "Admin demo workspace opened · No staff session",
    "Sample merchant directory loaded",
  ]);

  const requests = [...sampleRequests, ...signupRequests];
  const allMemberships = [
    ...memberships.map((m) => ({ ...m, fromSignupDemo: false })),
    ...signupRequests
      .filter((r) => r.status === "approved")
      .map((r) => ({
        id: `mem_${r.id}`,
        name: r.name,
        email: r.email,
        merchant: r.merchant,
        role: r.role ?? "viewer",
        status: "active" as MemberStatus,
        fromSignupDemo: true,
      })),
  ];

  const pendingRequests = requests.filter((r) => r.status === "pending").length;
  const activeMemberships = allMemberships.filter((m) => m.status === "active").length;
  const activeMerchants = merchants.filter((m) => m.status === "active").length;
  const suspendedMerchants = merchants.filter((m) => m.status === "suspended").length;

  const breadcrumb = findActivePathLabel(adminDemoGroups, view);

  function recordAction(message: string) {
    setAudit((current) => [`${message} · Just now`, ...current]);
  }

  function decideRequest(id: string, decision: Exclude<RequestStatus, "pending">) {
    const request = requests.find((item) => item.id === id);
    if (!request) return;
    const shared = signupRequests.find((item) => item.id === id);
    if (shared) {
      if (!decideSignupDemoRequest(id, decision)) return;
    } else {
      setSampleRequests((cur) => cur.map((item) => (item.id === id ? { ...item, status: decision } : item)));
    }
    if (decision === "approved" && !shared) {
      setMemberships((cur) => [
        ...cur,
        {
          id: `mem_sp_${String(cur.length + 1).padStart(3, "0")}`,
          name: request.name,
          email: request.email,
          merchant: request.merchant,
          role: "viewer",
          status: "active",
        },
      ]);
    }
    recordAction(`${decision === "approved" ? "Approved" : "Rejected"} ${request.email}'s access request`);
  }

  function toggleMembership(id: string) {
    const member = memberships.find((item) => item.id === id);
    if (!member) return;
    const status = member.status === "active" ? "suspended" : "active";
    setMemberships((cur) => cur.map((item) => (item.id === id ? { ...item, status } : item)));
    recordAction(`${status === "active" ? "Restored" : "Suspended"} ${member.email}'s membership`);
  }

  function toggleMerchant(id: string) {
    const merchant = merchants.find((item) => item.id === id);
    if (!merchant) return;
    const status = merchant.status === "active" ? "suspended" : "active";
    setMerchants((cur) => cur.map((item) => (item.id === id ? { ...item, status } : item)));
    recordAction(`${status === "active" ? "Reinstated" : "Suspended"} ${merchant.name}`);
  }

  function resetDemo() {
    setSampleRequests(initialRequests);
    setMemberships(initialMemberships);
    setMerchants(initialMerchants);
    setAudit(["Admin demo workspace opened · No staff session", "Sample merchant directory loaded"]);
    resetSignupDemoRequests();
    setView("overview");
  }

  return (
    <div className="portal-shell">
      {mobileOpen && (
        <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
      )}

      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="SmartPay Admin Demo">
        <div className="sidebar-brand">
          <Link to="/" onClick={() => setMobileOpen(false)}>
            <SmartPayLogo size="sm" variant="dark" accent="cyan" />
          </Link>
          <button className="mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="merchant-switcher-wrap">
          <div className="merchant-switcher">
            <span className="merchant-avatar" aria-hidden="true">SP</span>
            <span className="merchant-switcher-text">
              <strong>Platform Admin</strong>
              <small>Interactive staff demo</small>
            </span>
          </div>
        </div>

        <HierarchicalNav
          groups={adminDemoGroups}
          activeId={view}
          ariaLabel="Platform admin demo navigation"
          defaultExpandedIds={["onboarding-group", "oversight-group"]}
          onSelect={(item) => {
            setView(item.id as AdminDemoView);
            setMobileOpen(false);
          }}
        />

        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <div className="space-y-1 px-1">
            <Link
              to="/admin"
              className="flex h-9 items-center gap-2 rounded-[6px] px-2.5 text-[12.5px] font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
            >
              <ShieldCheck size={14} />
              <span>Open live Admin Console</span>
            </Link>
            <Link
              to="/demo"
              className="flex h-9 items-center gap-2 rounded-[6px] px-2.5 text-[12.5px] font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
            >
              <ArrowLeft size={14} />
              <span>Switch to Merchant Demo</span>
            </Link>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="flex min-w-0 items-center gap-3">
            <button className="mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
              <Menu size={20} />
            </button>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span className="hidden sm:inline">SmartPay Admin Demo</span>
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
            <span className="environment-label hidden md:inline">Sample Data</span>
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
            <button
              type="button"
              onClick={resetDemo}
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
                <div className="eyebrow">{breadcrumb.groupLabel || "Platform Control Plane"}</div>
                <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-[26px] font-bold tracking-[-0.025em] text-[#0B1220] dark:text-white">
                  {breadcrumb.itemLabel}
                </h1>
                <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
                  Interactive governance preview using browser-local sample records. No live staff session is created.
                </p>
              </div>
              <Link
                to="/demo/signup"
                className="inline-flex h-9 shrink-0 items-center rounded-[5px] border border-slate-300 bg-white px-4 text-[12.5px] font-semibold text-[#0B1220] hover:border-[#0B1220] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                Open Merchant Signup Demo
              </Link>
            </div>

            {view === "overview" && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 border-t border-l border-slate-200 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800">
                  {[
                    { label: "Active Merchants", value: activeMerchants },
                    { label: "Suspended Merchants", value: suspendedMerchants },
                    { label: "Pending Access Requests", value: pendingRequests },
                    { label: "Active Memberships", value: activeMemberships },
                  ].map((kpi) => (
                    <div key={kpi.label} className="border-r border-b border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1829]">
                      <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
                      <div className="mt-2 font-mono text-[24px] font-semibold tabular-nums text-[#0B1220] dark:text-white">
                        {kpi.value}
                      </div>
                    </div>
                  ))}
                </div>

                <SimpleTable
                  title="Pending access requests"
                  columns={["Applicant", "Email", "Merchant", "Status"]}
                  rows={requests.filter((r) => r.status === "pending").map((r) => [r.name, r.email, r.merchant, r.status])}
                  emptyText="No pending access requests remain."
                />
              </div>
            )}

            {view === "merchants" && (
              <div className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#F7F8FA] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:bg-[#0A1322] dark:text-slate-400">
                      <th className="px-5 py-2.5">Merchant</th>
                      <th className="px-5 py-2.5">Environment</th>
                      <th className="px-5 py-2.5">KYB</th>
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-5 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {merchants.map((m) => (
                      <tr key={m.id}>
                        <td className="px-5 py-3 font-semibold text-[#0B1220] dark:text-white">{m.name}</td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{m.environment}</td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{m.kyb}</td>
                        <td className="px-5 py-3 font-mono text-[12px] uppercase text-slate-600 dark:text-slate-300">{m.status}</td>
                        <td className="px-5 py-3 text-right">
                          <button type="button" onClick={() => toggleMerchant(m.id)} className="text-[12px] font-semibold text-[#059669] hover:underline dark:text-emerald-400">
                            {m.status === "active" ? "Suspend" : "Reinstate"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {view === "requests" && (
              <div className="overflow-x-auto border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#F7F8FA] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:bg-[#0A1322] dark:text-slate-400">
                      <th className="px-5 py-2.5">Applicant</th>
                      <th className="px-5 py-2.5">Merchant</th>
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-5 py-2.5 text-right">Decision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {requests.map((req) => (
                      <tr key={req.id}>
                        <td className="px-5 py-3">
                          <div className="font-semibold text-[#0B1220] dark:text-white">{req.name}</div>
                          <div className="text-[12px] text-slate-500 dark:text-slate-400">{req.email}</div>
                        </td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{req.merchant}</td>
                        <td className="px-5 py-3 font-mono text-[12px] uppercase text-slate-600 dark:text-slate-300">{req.status}</td>
                        <td className="px-5 py-3 text-right">
                          {req.status === "pending" ? (
                            <span className="inline-flex gap-3">
                              <button type="button" onClick={() => decideRequest(req.id, "approved")} className="text-[12px] font-semibold text-[#059669] hover:underline dark:text-emerald-400">
                                Approve
                              </button>
                              <button type="button" onClick={() => decideRequest(req.id, "rejected")} className="text-[12px] font-semibold text-red-600 hover:underline dark:text-red-400">
                                Reject
                              </button>
                            </span>
                          ) : (
                            <span className="text-[11.5px] text-slate-400">Recorded</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {view === "kyb" && (
              <SimpleTable
                title="KYB verification reviews"
                columns={["Organization", "Documents", "Jurisdiction", "Stage"]}
                rows={[
                  ["Fieldnote Studio", "3 uploaded (PDF)", "US / GH", "Under Review"],
                  ["Northstar Goods", "4 verified", "US", "Approved"],
                ]}
              />
            )}

            {view === "suspensions" && (
              <SimpleTable
                title="Organization suspension log"
                columns={["Organization", "Reason", "Current Status"]}
                rows={merchants.filter((m) => m.status === "suspended").map((m) => [m.name, "Compliance review hold", "Suspended"])}
                emptyText="No suspended organizations at this time."
              />
            )}

            {view === "memberships" && (
              <div className="overflow-x-auto border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#F7F8FA] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:bg-[#0A1322] dark:text-slate-400">
                      <th className="px-5 py-2.5">User</th>
                      <th className="px-5 py-2.5">Merchant</th>
                      <th className="px-5 py-2.5">Role</th>
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-5 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {allMemberships.map((m) => (
                      <tr key={m.id}>
                        <td className="px-5 py-3">
                          <div className="font-semibold text-[#0B1220] dark:text-white">{m.name}</div>
                          <div className="text-[12px] text-slate-500 dark:text-slate-400">{m.email}</div>
                        </td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{m.merchant}</td>
                        <td className="px-5 py-3 font-mono text-[12px] text-slate-600 dark:text-slate-300">{m.role}</td>
                        <td className="px-5 py-3 font-mono text-[12px] uppercase text-slate-600 dark:text-slate-300">{m.status}</td>
                        <td className="px-5 py-3 text-right">
                          {m.fromSignupDemo ? (
                            <span className="text-[11.5px] text-slate-400">Signup demo</span>
                          ) : (
                            <button type="button" onClick={() => toggleMembership(m.id)} className="text-[12px] font-semibold text-[#059669] hover:underline dark:text-emerald-400">
                              {m.status === "active" ? "Suspend" : "Restore"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {view === "staff-mfa" && (
              <SimpleTable
                title="Staff allowlist & MFA enforcement"
                columns={["Policy", "Requirement", "State"]}
                rows={[
                  ["Dedicated Staff OIDC", "Isolated identity provider", "Required"],
                  ["MFA Assertion", "Hardware key / TOTP", "Enforced"],
                  ["Allowlist Enforcement", "Server-side email allowlist", "Active"],
                ]}
              />
            )}

            {view === "api-keys" && (
              <SimpleTable
                title="Cross-merchant API key oversight"
                columns={["Merchant", "Created By", "Prefix", "State"]}
                rows={[
                  ["Northstar Goods", "avery@example.test", "sp_live_••••82b4", "Active"],
                  ["Fieldnote Studio", "taylor@example.test", "sp_test_••••10e9", "Active"],
                ]}
              />
            )}

            {view === "risk-escalations" && (
              <SimpleTable
                title="Global risk escalations"
                columns={["Reference", "Merchant", "Score", "Decision"]}
                rows={[
                  ["txn_sp_00941", "Northstar Goods", "78 / 100", "Held for review"],
                  ["txn_sp_00938", "Fieldnote Studio", "84 / 100", "Blocked by rule"],
                ]}
              />
            )}

            {view === "settlement-batches" && (
              <SimpleTable
                title="Platform settlement batches"
                columns={["Batch ID", "Currency", "Gross Total", "Status"]}
                rows={[
                  ["set_plat_2026_12", "USD", "USD 148,250.00", "Settled"],
                  ["set_plat_2026_13", "USD", "USD 32,400.00", "Scheduled"],
                ]}
              />
            )}

            {view === "ledger-integrity" && (
              <SimpleTable
                title="Double-entry parity checks"
                columns={["Currency", "Total Debits", "Total Credits", "Drift"]}
                rows={[
                  ["USD", "1,482,910.00", "1,482,910.00", "0.00"],
                  ["EUR", "294,120.50", "294,120.50", "0.00"],
                  ["GHS", "812,400.00", "812,400.00", "0.00"],
                ]}
              />
            )}

            {view === "dispute-monitoring" && (
              <SimpleTable
                title="Chargeback & dispute monitoring"
                columns={["Case ID", "Merchant", "Amount", "Deadline"]}
                rows={[
                  ["cb_sp_001", "Northstar Goods", "USD 275.00", "7 days left"],
                ]}
              />
            )}

            {view === "audit" && (
              <SimpleTable
                title="Administrator audit log"
                columns={["Event"]}
                rows={audit.map((entry) => [entry])}
              />
            )}

            {view === "providers" && (
              <SimpleTable
                title="Payment rail routing health"
                columns={["Rail", "Provider", "Mode", "Status"]}
                rows={[
                  ["Card Acquiring", "Primary Card Rail", "Read-only", "Nominal"],
                  ["Mobile Money", "Regional MoMo Hub", "Read-only", "Nominal"],
                  ["Sandbox Simulator", "SmartPay Internal", "Active", "Nominal"],
                ]}
              />
            )}

            {view === "job-queue" && (
              <SimpleTable
                title="Webhooks & background jobs"
                columns={["Queue", "Pending", "Retrying", "Dead Letter"]}
                rows={[
                  ["Webhook Deliveries", "0", "1", "0"],
                  ["Settlement Outbox", "0", "0", "0"],
                ]}
              />
            )}

            {view === "config" && (
              <SimpleTable
                title="Platform configuration overview"
                columns={["Control", "Value", "Scope"]}
                rows={[
                  ["Staff OIDC Isolation", "Enabled", "Global"],
                  ["Double-Entry Enforcement", "Transactional SQL", "Global"],
                  ["Idempotency Retention", "24h Window", "API v1"],
                ]}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function SimpleTable({
  title,
  columns,
  rows,
  emptyText = "No records found.",
}: {
  title: string;
  columns: string[];
  rows: string[][];
  emptyText?: string;
}) {
  return (
    <div className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1829]">
      <div className="border-b border-slate-200 px-5 py-3.5 text-[13px] font-semibold text-[#0B1220] dark:border-slate-800 dark:text-white">
        {title}
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-slate-500 dark:text-slate-400">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            {columns.length > 1 && (
              <thead>
                <tr className="border-b border-slate-200 bg-[#F7F8FA] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:border-slate-800 dark:bg-[#0A1322] dark:text-slate-400">
                  {columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-5 py-2.5">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row, idx) => (
                <tr key={idx}>
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className={`px-5 py-3 ${
                        ci === 0 || /^\d[\d,.\s/]+$/.test(cell) || cell.includes("USD") || cell.includes("EUR") || cell.includes("GHS")
                          ? "font-mono text-[12px] tabular-nums text-[#0B1220] dark:text-slate-100"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
