import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  Building2,
  KeyRound,
  LogOut,
  Menu,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  X,
} from "lucide-react";
import {
  platformAdminApi,
  PlatformAdminApiError,
  type AdminAccessRequest,
  type AdminAuthStatus,
  type AdminMembership,
  type AdminRole,
  type AdminSession,
} from "./platform-admin-api";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import {
  HierarchicalNav,
  findActivePathLabel,
  type NavGroupDefinition,
} from "./components/layout/HierarchicalNav";
import { ThemeToggleButton } from "./theme-context";

type AdminView =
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

const platformAdminGroups: NavGroupDefinition[] = [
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

const roles: AdminRole[] = ["owner", "admin", "developer", "finance", "viewer"];

function Loading({ label }: { label: string }) {
  return <div className="admin-loading" role="status">{label}</div>;
}

function ErrorNotice({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : "The request failed.";
  return <div className="admin-error" role="alert">{message}</div>;
}

function AdminLogin({ status }: { status: AdminAuthStatus }) {
  const error = new URLSearchParams(window.location.search).get("error");
  const errorMessage: Record<string, string> = {
    access_denied: "This verified identity is not on the SmartPay staff allowlist.",
    mfa_required: "Your sign-in did not confirm MFA. Ask an administrator to verify the MFA policy.",
    provider_unavailable: "SmartPay could not reach the configured staff identity provider.",
    verified_email_required: "The staff identity provider must return a verified email.",
    sign_in_expired: "The staff sign-in request expired. Start again.",
    admin_auth_not_configured: "Staff sign-in is not configured for this environment.",
  };

  return (
    <main className="admin-login-page">
      <div className="fixed top-5 right-5 z-20">
        <ThemeToggleButton />
      </div>
      <section className="admin-login-card">
        <div className="mb-4">
          <SmartPayLogo size="md" layout="stacked" variant="light" accent="cyan" showTagline />
        </div>
        <div className="admin-eyebrow">Staff Operations Console</div>
        <h1>Administrator sign in</h1>
        <p>
          This isolated control plane is restricted to allowlisted SmartPay staff and enforces MFA.
        </p>
        {error && (
          <div className="admin-error" role="alert">
            {errorMessage[error] ?? "Administrator sign-in could not be completed."}
          </div>
        )}
        {!status.configured ? (
          <div className="admin-config-notice" role="status">
            <strong>Staff sign-in is not configured yet.</strong>
            <p>Configure a dedicated OIDC application, MFA policy, and server-side staff allowlist.</p>
            <details>
              <summary>Missing or invalid configuration</summary>
              <ul>
                {status.missingConfiguration.map((name) => <li key={name}>{name}</li>)}
                {status.invalidConfiguration.map((name) => <li key={name}>{name} needs attention</li>)}
              </ul>
            </details>
          </div>
        ) : (
          <button className="admin-primary-button" type="button" onClick={platformAdminApi.startLogin}>
            Continue with staff identity provider <ShieldCheck size={17} />
          </button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Link className="admin-back-link" to="/login">Return to Merchant Portal</Link>
          <Link className="admin-back-link" to="/admin-demo">Preview Admin Demo</Link>
        </div>
        <small className="admin-login-footnote">
          Merchant workspace roles do not grant platform administrator access.
        </small>
      </section>
    </main>
  );
}

function AdminSummary({ session }: { session: AdminSession }) {
  const query = useQuery({
    queryKey: ["platform-admin-dashboard"],
    queryFn: platformAdminApi.getDashboard,
  });
  if (query.isPending) return <Loading label="Loading SmartPay platform summary…" />;
  if (query.isError) return <ErrorNotice error={query.error} />;
  const dashboard = query.data;
  const countFor = (rows: Array<{ status: string; count: number }>, status: string) =>
    rows.find((row) => row.status === status)?.count ?? 0;
  const providerSummary = Array.isArray(dashboard.providers)
    ? dashboard.providers.map((provider, index) => {
        if (typeof provider !== "object" || provider === null) return `Provider ${index + 1}`;
        const values = Object.values(provider as Record<string, unknown>).filter(
          (value) => typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        );
        return values.map(String).join(" · ") || `Provider ${index + 1}`;
      })
    : [];

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">Platform Overview</div>
          <h1>System summary</h1>
          <p>Cross-merchant health, access queue, and credential ownership. Secrets are never exposed.</p>
        </div>
      </div>
      <div className="admin-metric-grid">
        <Metric label="Active merchants" value={countFor(dashboard.merchants, "active")} />
        <Metric label="Suspended merchants" value={countFor(dashboard.merchants, "suspended")} />
        <Metric label="Active memberships" value={dashboard.memberships.active} />
        <Metric label="Pending requests" value={countFor(dashboard.accessRequests, "pending")} />
      </div>
      <div className="admin-metric-grid admin-credential-metrics">
        <Metric label="Active API keys" value={dashboard.apiKeys.counts.active} />
        <Metric label="Revoked API keys" value={dashboard.apiKeys.counts.revoked} />
        <Metric label="Expired API keys" value={dashboard.apiKeys.counts.expired} />
      </div>
      <Panel
        title="Active API keys by creator"
        description="Grouped by merchant and verified portal identity. Secret values are never displayed."
      >
        {dashboard.apiKeys.byCreator.length ? (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead><tr><th>Merchant</th><th>Created by</th><th>Active keys</th></tr></thead>
              <tbody>
                {dashboard.apiKeys.byCreator.map((row) => (
                  <tr key={`${row.merchant_id}-${row.creator_email}`}>
                    <td>{row.merchant_name}</td>
                    <td>{row.creator_email}</td>
                    <td>{row.active_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="admin-empty">There are no active API keys.</p>}
      </Panel>
      <Panel
        title="Transaction aggregates"
        description="Platform-level totals by currency without exposing individual customer records."
      >
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead><tr><th>Currency</th><th>Transactions</th><th>Total minor units</th></tr></thead>
            <tbody>
              {dashboard.transactionSummary.map((row) => (
                <tr key={row.currency}>
                  <td>{row.currency}</td>
                  <td>{row.transaction_count}</td>
                  <td>{row.total_amount_minor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel
        title="Provider routing health"
        description="Read-only health status for configured payment rails."
      >
        {providerSummary.length ? (
          <ul className="admin-provider-list">
            {providerSummary.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
          </ul>
        ) : <p className="admin-empty">No provider health data is available.</p>}
      </Panel>
      <p className="admin-safe-note">
        Signed in as {session.user.email}. All administrator mutations are recorded in the audit log.
      </p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="admin-metric">
      <span>{label}</span>
      <strong>{value.toLocaleString()}</strong>
    </article>
  );
}

function Panel({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="admin-panel">
      <header>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function AccessRequests({ session }: { session: AdminSession }) {
  const client = useQueryClient();
  const requests = useQuery({ queryKey: ["platform-admin-requests"], queryFn: platformAdminApi.getAccessRequests });
  const merchants = useQuery({ queryKey: ["platform-admin-merchants"], queryFn: platformAdminApi.getMerchants });
  const [assignments, setAssignments] = useState<Record<string, { merchantId: string; role: AdminRole }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: ({ request, decision }: { request: AdminAccessRequest; decision: "approve" | "reject" }) =>
      platformAdminApi.decideAccessRequest(
        request.id,
        decision,
        session.csrfToken,
        decision === "approve" ? assignments[request.id] : undefined
      ),
    onSuccess: async (_result, variables) => {
      setMessage(`Access request ${variables.decision === "approve" ? "approved" : "rejected"}.`);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["platform-admin-requests"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-memberships"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-dashboard"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-audit"] }),
      ]);
    },
  });
  if (requests.isPending || merchants.isPending) return <Loading label="Loading access requests…" />;
  if (requests.isError) return <ErrorNotice error={requests.error} />;
  if (merchants.isError) return <ErrorNotice error={merchants.error} />;
  const pending = requests.data.requests.filter((item) => item.status === "pending");

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">Access Control</div>
          <h1>Access requests</h1>
          <p>Approve verified sign-up requests to create explicit merchant memberships.</p>
        </div>
      </div>
      {message && <div className="admin-success" role="status">{message}</div>}
      {mutation.isError && <ErrorNotice error={mutation.error} />}
      {pending.length === 0 ? (
        <p className="admin-empty">There are no pending access requests.</p>
      ) : (
        pending.map((request) => {
          const assignment = assignments[request.id] ?? {
            merchantId: merchants.data[0]?.id ?? "",
            role: "viewer" as AdminRole,
          };
          return (
            <article className="admin-request-card" key={request.id}>
              <div className="admin-request-person">
                <strong>{request.display_name}</strong>
                <span>{request.email}</span>
                <small>{request.provider} · {new Date(request.created_at).toLocaleString()}</small>
              </div>
              <label>
                Merchant
                <select
                  value={assignment.merchantId}
                  onChange={(event) =>
                    setAssignments((current) => ({
                      ...current,
                      [request.id]: { ...assignment, merchantId: event.target.value },
                    }))
                  }
                >
                  {merchants.data
                    .filter((merchant) => merchant.status === "active")
                    .map((merchant) => (
                      <option key={merchant.id} value={merchant.id}>
                        {merchant.name} ({merchant.id})
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Role
                <select
                  value={assignment.role}
                  onChange={(event) =>
                    setAssignments((current) => ({
                      ...current,
                      [request.id]: { ...assignment, role: event.target.value as AdminRole },
                    }))
                  }
                >
                  {roles.map((role) => <option key={role} value={role}>{role}</option>)}
                </select>
              </label>
              <div className="admin-row-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  disabled={!assignment.merchantId || mutation.isPending}
                  onClick={() => mutation.mutate({ request, decision: "approve" })}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate({ request, decision: "reject" })}
                >
                  Reject
                </button>
              </div>
            </article>
          );
        })
      )}
    </div>
  );
}

function Memberships({ session }: { session: AdminSession }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["platform-admin-memberships"], queryFn: platformAdminApi.getMemberships });
  const merchants = useQuery({ queryKey: ["platform-admin-merchants"], queryFn: platformAdminApi.getMerchants });
  const [merchantId, setMerchantId] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("viewer");
  const [verified, setVerified] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { role: AdminRole; status: "active" | "suspended" }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      platformAdminApi.createMembership(
        { merchantId, email, role, verifiedEmailConfirmed: true },
        session.csrfToken
      ),
    onSuccess: async () => {
      setEmail("");
      setVerified(false);
      setMessage("Membership provisioned. The user must sign in with a verified identity.");
      await Promise.all([
        client.invalidateQueries({ queryKey: ["platform-admin-memberships"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-dashboard"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-audit"] }),
      ]);
    },
  });
  const update = useMutation({
    mutationFn: ({ id, values }: { id: string; values: { role: AdminRole; status: "active" | "suspended" } }) =>
      platformAdminApi.updateMembership(id, values, session.csrfToken),
    onSuccess: async () => {
      setMessage("Membership updated.");
      await Promise.all([
        client.invalidateQueries({ queryKey: ["platform-admin-memberships"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-dashboard"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-audit"] }),
      ]);
    },
  });
  if (query.isPending || merchants.isPending) return <Loading label="Loading memberships…" />;
  if (query.isError) return <ErrorNotice error={query.error} />;
  if (merchants.isError) return <ErrorNotice error={merchants.error} />;

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }
  function draftFor(item: AdminMembership) {
    return drafts[item.id] ?? { role: item.role, status: item.status };
  }
  function setDraft(item: AdminMembership, next: { role: AdminRole; status: "active" | "suspended" }) {
    setDrafts((current) => ({ ...current, [item.id]: next }));
  }

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">Access Control</div>
          <h1>Merchant memberships</h1>
          <p>Assign least-privilege roles. Merchant access never grants platform administrator scopes.</p>
        </div>
      </div>
      {message && <div className="admin-success" role="status">{message}</div>}
      {(create.isError || update.isError) && <ErrorNotice error={create.error ?? update.error} />}
      <Panel
        title="Provision membership"
        description="The email must be verified by the identity provider before access is used."
      >
        <form className="admin-provision-form" onSubmit={submit}>
          <label>
            Email
            <input type="email" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label>
            Merchant
            <select required value={merchantId} onChange={(event) => setMerchantId(event.target.value)}>
              <option value="">Select an active merchant</option>
              {merchants.data
                .filter((merchant) => merchant.status === "active")
                .map((merchant) => (
                  <option key={merchant.id} value={merchant.id}>
                    {merchant.name} ({merchant.id})
                  </option>
                ))}
            </select>
          </label>
          <label>
            Role
            <select value={role} onChange={(event) => setRole(event.target.value as AdminRole)}>
              {roles.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="admin-confirm-check">
            <input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} />
            I confirm this email has been verified by the identity provider.
          </label>
          <button className="admin-primary-button" type="submit" disabled={!merchantId || !verified || create.isPending}>
            Provision membership
          </button>
        </form>
      </Panel>
      <Panel
        title="Existing memberships"
        description="Role and status changes take effect immediately and are audited."
      >
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead><tr><th>Email</th><th>Merchant</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {query.data.map((item) => {
                const draft = draftFor(item);
                return (
                  <tr key={item.id}>
                    <td>{item.email}</td>
                    <td>{item.merchant_name ?? item.merchant_id}</td>
                    <td>
                      <select
                        aria-label={`Role for ${item.email}`}
                        value={draft.role}
                        onChange={(event) => setDraft(item, { ...draft, role: event.target.value as AdminRole })}
                      >
                        {roles.map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`Status for ${item.email}`}
                        value={draft.status}
                        onChange={(event) => setDraft(item, { ...draft, status: event.target.value as "active" | "suspended" })}
                      >
                        <option value="active">active</option>
                        <option value="suspended">suspended</option>
                      </select>
                    </td>
                    <td>
                      <button
                        className="admin-secondary-button"
                        type="button"
                        disabled={update.isPending || (draft.role === item.role && draft.status === item.status)}
                        onClick={() => update.mutate({ id: item.id, values: draft })}
                      >
                        Save
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function Merchants({ session }: { session: AdminSession }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["platform-admin-merchants"], queryFn: platformAdminApi.getMerchants });
  const mutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "suspended" }) =>
      platformAdminApi.updateMerchant(id, status, session.csrfToken),
    onSuccess: async (_result, variables) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["platform-admin-merchants"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-dashboard"] }),
        client.invalidateQueries({ queryKey: ["platform-admin-audit"] }),
      ]);
      setMessage(`Merchant ${variables.status === "active" ? "reactivated" : "suspended"}.`);
    },
  });
  const [message, setMessage] = useState<string | null>(null);
  if (query.isPending) return <Loading label="Loading merchants…" />;
  if (query.isError) return <ErrorNotice error={query.error} />;

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">Platform Control</div>
          <h1>Merchant organizations</h1>
          <p>Suspending an organization immediately blocks member access to merchant workspaces.</p>
        </div>
      </div>
      {message && <div className="admin-success" role="status">{message}</div>}
      {mutation.isError && <ErrorNotice error={mutation.error} />}
      <Panel title="Organizations" description="Closed organizations cannot be reactivated from this console.">
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead><tr><th>Name</th><th>ID</th><th>Status</th><th>Created</th><th>Action</th></tr></thead>
            <tbody>
              {query.data.map((merchant) => (
                <tr key={merchant.id}>
                  <td>{merchant.name}</td>
                  <td className="font-mono">{merchant.id}</td>
                  <td>{merchant.status}</td>
                  <td>{new Date(merchant.created_at).toLocaleDateString()}</td>
                  <td>
                    {merchant.status !== "closed" && (
                      <button
                        className="admin-secondary-button"
                        type="button"
                        disabled={mutation.isPending}
                        onClick={() => {
                          const next = merchant.status === "active" ? "suspended" : "active";
                          if (window.confirm(`${next === "suspended" ? "Suspend" : "Reactivate"} ${merchant.name}?`)) {
                            mutation.mutate({ id: merchant.id, status: next });
                          }
                        }}
                      >
                        {merchant.status === "active" ? "Suspend" : "Reactivate"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function AuditLog() {
  const query = useQuery({ queryKey: ["platform-admin-audit"], queryFn: platformAdminApi.getAudit });
  if (query.isPending) return <Loading label="Loading audit events…" />;
  if (query.isError) return <ErrorNotice error={query.error} />;
  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">Accountability</div>
          <h1>Administrator audit log</h1>
          <p>Recent platform administrator sign-ins and control-plane mutations.</p>
        </div>
      </div>
      <Panel title="Recent events" description="Records actor, target, request ID, and action details.">
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Target</th><th>Request ID</th></tr></thead>
            <tbody>
              {query.data.map((event) => (
                <tr key={event.id}>
                  <td>{new Date(event.created_at).toLocaleString()}</td>
                  <td>{event.actor_email ?? "Unverified identity"}</td>
                  <td>{event.action}</td>
                  <td>{event.target_type} · {event.target_id}</td>
                  <td className="font-mono">{event.request_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function GovernanceNoticePanel({
  eyebrow,
  title,
  description,
  points,
}: {
  eyebrow: string;
  title: string;
  description: string;
  points: Array<{ label: string; detail: string }>;
}) {
  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div>
          <div className="admin-eyebrow">{eyebrow}</div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </div>
      <Panel title="Control plane status" description="Enforced server-side inside the isolated platform administrator boundary.">
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {points.map((point) => (
            <div key={point.label} className="grid grid-cols-1 gap-1 py-3.5 text-[13px] sm:grid-cols-[220px_1fr]">
              <strong className="text-[#0B1220] dark:text-white">{point.label}</strong>
              <span className="text-slate-600 dark:text-slate-300">{point.detail}</span>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function PlatformAdminDashboard({ session }: { session: AdminSession }) {
  const [view, setView] = useState<AdminView>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const logout = useMutation({
    mutationFn: () => platformAdminApi.logout(session.csrfToken),
    onSuccess: () => window.location.assign("/admin/login"),
    onError: (error) => setLogoutError(error instanceof Error ? error.message : "Sign-out failed"),
  });
  const breadcrumb = findActivePathLabel(platformAdminGroups, view);

  return (
    <div className="portal-shell">
      {mobileOpen && (
        <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
      )}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="SmartPay Platform Admin">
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
              <small>Isolated control plane</small>
            </span>
          </div>
        </div>
        <HierarchicalNav
          groups={platformAdminGroups}
          activeId={view}
          ariaLabel="Administrator navigation"
          defaultExpandedIds={["onboarding-group", "identity-group"]}
          onSelect={(item) => {
            setView(item.id as AdminView);
            setMobileOpen(false);
          }}
        />
        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <div className="profile-row">
            <div className="profile-avatar" aria-hidden="true">
              {session.user.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="profile-info">
              <strong>{session.user.displayName}</strong>
              <small>{session.user.email}</small>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Sign out of admin console"
              title="Sign out"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut size={16} />
            </button>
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
              <span className="hidden sm:inline">SmartPay Admin</span>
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
            <span className="environment-label hidden md:inline">Staff Console</span>
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
          </div>
        </header>
        {logoutError && <div className="admin-error m-4" role="alert">{logoutError}</div>}
        {view === "overview" && <AdminSummary session={session} />}
        {view === "requests" && <AccessRequests session={session} />}
        {view === "memberships" && <Memberships session={session} />}
        {view === "merchants" && <Merchants session={session} />}
        {view === "audit" && <AuditLog />}
        {view === "kyb" && (
          <GovernanceNoticePanel
            eyebrow="Merchants & Onboarding"
            title="KYB verification reviews"
            description="Review submitted business verification profiles and transition organizations cleanly from In Progress to Approved or Rejected."
            points={[
              { label: "Document validation", detail: "10MB file size cap and MIME verification enforced on upload." },
              { label: "State machine", detail: "NOT_STARTED → IN_PROGRESS → SUBMITTED → UNDER_REVIEW → APPROVED / REJECTED." },
              { label: "Audit trail", detail: "Every review outcome records the verifying staff identity and timestamp." },
            ]}
          />
        )}
        {view === "suspensions" && <Merchants session={session} />}
        {view === "staff-mfa" && (
          <GovernanceNoticePanel
            eyebrow="Access & Identity"
            title="Staff allowlist & MFA policy"
            description="Platform administrator access requires both verified staff identity allowlisting and multi-factor authentication."
            points={[
              { label: "Dedicated OIDC", detail: "Isolated from merchant workspace sign-in sessions and cookies." },
              { label: "MFA enforcement", detail: "Missing MFA assertions terminate sign-in before issuing a staff session." },
              { label: "Server allowlist", detail: "Merchant owner/admin roles never grant platform admin privileges." },
            ]}
          />
        )}
        {view === "api-keys" && <AdminSummary session={session} />}
        {view === "risk-escalations" && (
          <GovernanceNoticePanel
            eyebrow="Risk & Treasury Oversight"
            title="Global risk escalations"
            description="Monitor cross-merchant transactions held by deterministic risk scoring rules."
            points={[
              { label: "Review threshold", detail: "High-score transactions pause capture pending manual merchant or staff clearance." },
              { label: "Rule attribution", detail: "Each evaluation logs every matched rule, weight delta, and final decision." },
            ]}
          />
        )}
        {view === "settlement-batches" && (
          <GovernanceNoticePanel
            eyebrow="Risk & Treasury Oversight"
            title="Settlement batches"
            description="Inspect aggregate scheduled batches across configured currencies and clearing rails."
            points={[
              { label: "Batch integrity", detail: "Batches reconcile directly against settled ledger lines before payout release." },
              { label: "Read-only oversight", detail: "Automated payout release requires dual-control sign-off." },
            ]}
          />
        )}
        {view === "ledger-integrity" && (
          <GovernanceNoticePanel
            eyebrow="Risk & Treasury Oversight"
            title="Ledger integrity checks"
            description="Verify continuous debit/credit balance parity across the atomic double-entry journal."
            points={[
              { label: "Atomic posting", detail: "Debit and credit entries commit inside one PostgreSQL transaction." },
              { label: "Zero-drift invariant", detail: "Sum(debits) must equal Sum(credits) for every committed journal reference." },
            ]}
          />
        )}
        {view === "dispute-monitoring" && (
          <GovernanceNoticePanel
            eyebrow="Risk & Treasury Oversight"
            title="Dispute monitoring"
            description="Track open chargebacks, evidence submission deadlines, and merchant dispute ratios."
            points={[
              { label: "Evidence timeline", detail: "Merchant responses attach directly to authorized payment records." },
              { label: "Aging alerts", detail: "Monitor approaching network response deadlines across merchants." },
            ]}
          />
        )}
        {view === "providers" && <AdminSummary session={session} />}
        {view === "job-queue" && (
          <GovernanceNoticePanel
            eyebrow="System & Audit"
            title="Webhooks & job queue"
            description="Monitor outbox delivery status, retrying webhook attempts, and dead-letter exceptions."
            points={[
              { label: "HMAC signing", detail: "All outbound webhooks sign payload timestamps for replay protection." },
              { label: "Bounded retries", detail: "Failed endpoints back off deterministically without blocking core payments." },
            ]}
          />
        )}
        {view === "config" && (
          <GovernanceNoticePanel
            eyebrow="System & Audit"
            title="Platform configuration"
            description="Read-only summary of active environment controls and security safeguards."
            points={[
              { label: "Isolation", detail: "Merchant APIs (/v1/*) and Admin APIs (/admin/api/*) enforce separate session verification." },
              { label: "Idempotency", detail: "Mutating payment, refund, and ledger endpoints require idempotency keys." },
            ]}
          />
        )}
        <footer className="admin-footer">
          <KeyRound size={14} /> SmartPay Platform Admin · Seamless Payments, Smarter Control.
        </footer>
      </main>
    </div>
  );
}

export default function PlatformAdminConsole() {
  const statusQuery = useQuery({
    queryKey: ["platform-admin-status"],
    queryFn: platformAdminApi.getStatus,
    retry: false,
  });
  const sessionQuery = useQuery({
    queryKey: ["platform-admin-session"],
    queryFn: platformAdminApi.getSession,
    enabled: statusQuery.data?.configured === true,
    retry: false,
  });

  if (statusQuery.isPending) return <Loading label="Loading SmartPay staff console…" />;
  if (statusQuery.isError) return <ErrorNotice error={statusQuery.error} />;
  if (!statusQuery.data.configured) return <AdminLogin status={statusQuery.data} />;
  if (sessionQuery.isPending) return <Loading label="Verifying staff session…" />;
  if (sessionQuery.isError) {
    if (sessionQuery.error instanceof PlatformAdminApiError && sessionQuery.error.status === 401) {
      return <AdminLogin status={statusQuery.data} />;
    }
    return <ErrorNotice error={sessionQuery.error} />;
  }
  return <PlatformAdminDashboard session={sessionQuery.data} />;
}
