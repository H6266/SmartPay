import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Plus, ShieldCheck, UserPlus, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  portalApi,
  type MerchantMembership,
  type SupportedCurrency,
} from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatMinorUnits } from "../../format";
import { usePortalSession } from "../../session-context";

const ROLES: MerchantMembership["role"][] = [
  "owner",
  "admin",
  "finance",
  "operator",
  "developer",
  "auditor",
  "viewer",
];
const CURRENCIES: SupportedCurrency[] = ["USD", "EUR", "GBP", "GHS", "NGN", "KES", "UGX", "ZAR"];

export default function TeamAndApprovalsPage({ initialTab = "team" }: { initialTab?: "team" | "approvals" }) {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"team" | "approvals">(initialTab);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<MerchantMembership["role"] | "">("");

  // Approval policy form
  const [polAction, setPolAction] = useState<"refund" | "transfer" | "">("");
  const [polCurrency, setPolCurrency] = useState<SupportedCurrency | "">("");
  const [polThreshold, setPolThreshold] = useState("");
  const [polRequired, setPolRequired] = useState("");

  // Comments keyed by request id
  const [comments, setComments] = useState<Record<string, string>>({});

  const teamQuery = useQuery({ queryKey: ["team-and-approvals"], queryFn: portalApi.getTeam });

  const inviteMutation = useMutation({
    mutationFn: portalApi.createTeamInvitation,
    onSuccess: (res) => {
      setFeedback({ kind: "success", text: `Invitation created for ${res.invitation.email} (${res.invitation.role}). When they sign in with Google using that email, access is granted automatically.` });
      setInviteEmail("");
      setInviteRole("");
      void queryClient.invalidateQueries({ queryKey: ["team-and-approvals"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not send invitation." }),
  });

  const revokeMutation = useMutation({
    mutationFn: portalApi.revokeTeamInvitation,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["team-and-approvals"] }),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: MerchantMembership["role"] }) =>
      portalApi.updateTeamMemberRole(id, role),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["team-and-approvals"] }),
  });

  const policyMutation = useMutation({
    mutationFn: portalApi.upsertApprovalPolicy,
    onSuccess: () => {
      setFeedback({ kind: "success", text: "Approval threshold policy saved." });
      setPolAction("");
      setPolCurrency("");
      setPolThreshold("");
      setPolRequired("");
      void queryClient.invalidateQueries({ queryKey: ["team-and-approvals"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not save policy." }),
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, decision, comment }: { id: string; decision: "approve" | "reject"; comment: string }) =>
      portalApi.resolveApproval(id, { decision, comment }),
    onSuccess: (res) => {
      setFeedback({ kind: "success", text: `Approval request updated: ${res.status}.` });
      void queryClient.invalidateQueries({ queryKey: ["team-and-approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["ledger"] });
      void queryClient.invalidateQueries({ queryKey: ["refunds"] });
      void queryClient.invalidateQueries({ queryKey: ["transfers"] });
    },
    onError: (err) => setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to process approval." }),
  });

  const canManageTeam = session.scopes.includes("team:write");
  const canApprove = session.scopes.includes("approvals:write");
  const pendingApprovals = (teamQuery.data?.requests ?? []).filter((r) => r.status === "pending").length;

  function handleInvite(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!inviteEmail.trim() || !inviteRole) {
      setFeedback({ kind: "error", text: "Enter an email address and select a role." });
      return;
    }
    inviteMutation.mutate({ email: inviteEmail.trim(), role: inviteRole });
  }

  function handlePolicy(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const thresholdMinor = Number(polThreshold);
    const requiredApprovers = Number(polRequired);
    if (!polAction || !polCurrency || !Number.isSafeInteger(thresholdMinor) || thresholdMinor <= 0) {
      setFeedback({ kind: "error", text: "Choose action, currency, and a positive minor-unit threshold." });
      return;
    }
    if (!Number.isInteger(requiredApprovers) || requiredApprovers < 1 || requiredApprovers > 5) {
      setFeedback({ kind: "error", text: "Required approvers must be between 1 and 5." });
      return;
    }
    policyMutation.mutate({
      actionType: polAction,
      currency: polCurrency,
      thresholdMinor,
      requiredApprovers,
      active: true,
    });
  }

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="GOVERNANCE"
        title="Team and approval workflows"
        description="Assign least-privilege merchant roles, invite collaborators, and enforce dual-control thresholds for high-value refunds and transfers."
        actions={
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1a2e] p-0.5" role="tablist">
            <button
              role="tab"
              type="button"
              aria-selected={tab === "team"}
              onClick={() => setTab("team")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === "team" ? "bg-emerald-600 dark:bg-emerald-600 text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"}`}
            >
              Team & policies
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={tab === "approvals"}
              onClick={() => setTab("approvals")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === "approvals" ? "bg-emerald-600 dark:bg-emerald-600 text-white" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"}`}
            >
              Approvals inbox ({pendingApprovals})
            </button>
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

      {teamQuery.isPending && <div className="table-state">Loading team and governance records…</div>}
      {teamQuery.isError && <div className="table-state table-error">{teamQuery.error.message}</div>}

      {teamQuery.data && tab === "team" && (
        <div className="space-y-5">
          {canManageTeam && (
            <form onSubmit={handleInvite} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">Invite team member</h2>
              <div className="grid gap-3 md:grid-cols-[1fr_220px_auto]">
                <input className="text-input" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="colleague@company.com" required />
                <select className="text-input" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as MerchantMembership["role"])} required>
                  <option value="">Select role</option>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <button type="submit" disabled={inviteMutation.isPending} className="button button-primary">
                  <UserPlus size={14} /> Invite
                </button>
              </div>
            </form>
          )}

          <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Workspace members</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{teamQuery.data.members.length} members</span>
            </div>
            <div className="responsive-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {teamQuery.data.members.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.email}</strong></td>
                      <td>
                        {canManageTeam ? (
                          <select
                            value={m.role}
                            onChange={(e) => roleMutation.mutate({ id: m.id, role: e.target.value as MerchantMembership["role"] })}
                            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1a2e] px-2 py-1 text-xs capitalize"
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="capitalize">{m.role}</span>
                        )}
                      </td>
                      <td className="capitalize">{m.status}</td>
                      <td className="tabular-nums">{new Date(m.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {teamQuery.data.invitations.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
              <div className="border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Invitations</h2>
              </div>
              <div className="responsive-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Expires</th>
                      {canManageTeam && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {teamQuery.data.invitations.map((inv) => (
                      <tr key={inv.id}>
                        <td><strong>{inv.email}</strong></td>
                        <td className="capitalize">{inv.role}</td>
                        <td className="capitalize">{inv.status}</td>
                        <td className="tabular-nums">{new Date(inv.expiresAt).toLocaleDateString()}</td>
                        {canManageTeam && (
                          <td>
                            {inv.status === "pending" && (
                              <button type="button" className="text-action text-danger" onClick={() => revokeMutation.mutate(inv.id)}>
                                Revoke
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e] p-5">
            <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Approval threshold policies</h2>
            <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
              Any refund or transfer at or above the threshold waits in the Approvals Inbox until enough reviewers approve it.
            </p>
            {canManageTeam && (
              <form onSubmit={handlePolicy} className="mb-4 grid gap-3 border-b border-slate-100 dark:border-slate-800 pb-4 md:grid-cols-5">
                <select className="text-input" value={polAction} onChange={(e) => setPolAction(e.target.value as "refund" | "transfer")} required>
                  <option value="">Action</option>
                  <option value="refund">Refund</option>
                  <option value="transfer">Transfer</option>
                </select>
                <select className="text-input" value={polCurrency} onChange={(e) => setPolCurrency(e.target.value as SupportedCurrency)} required>
                  <option value="">Currency</option>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input className="text-input tabular-nums" type="number" min={1} value={polThreshold} onChange={(e) => setPolThreshold(e.target.value)} placeholder="Threshold (minor)" required />
                <input className="text-input tabular-nums" type="number" min={1} max={5} value={polRequired} onChange={(e) => setPolRequired(e.target.value)} placeholder="Approvers (1-5)" required />
                <button type="submit" disabled={policyMutation.isPending} className="button button-primary">
                  <Plus size={14} /> Save policy
                </button>
              </form>
            )}
            <div className="responsive-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Currency</th>
                    <th>Threshold (minor units)</th>
                    <th>Required approvers</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {teamQuery.data.policies.map((p) => (
                    <tr key={p.id}>
                      <td className="capitalize"><strong>{p.actionType}</strong></td>
                      <td>{p.currency}</td>
                      <td className="tabular-nums">{formatMinorUnits(p.thresholdMinor)}</td>
                      <td className="tabular-nums">{p.requiredApprovers}</td>
                      <td>{p.active ? "Active" : "Disabled"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {teamQuery.data && tab === "approvals" && (
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1a2e]">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pending & completed approvals</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{teamQuery.data.requests.length} total</span>
          </div>
          {teamQuery.data.requests.length === 0 ? (
            <div className="table-state">
              <ShieldCheck size={20} className="mx-auto mb-2 text-[#788981]" />
              No approval requests yet. Refunds or transfers meeting your policy threshold will appear here automatically.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {teamQuery.data.requests.map((req) => (
                <article key={req.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <strong className="uppercase text-emerald-700 dark:text-emerald-300">{req.actionType}</strong>
                        <span>·</span>
                        <span className="tabular-nums font-semibold">{formatMinorUnits(req.amountMinor)} {req.currency}</span>
                        <span>·</span>
                        <span className={`font-semibold uppercase ${req.status === "approved" ? "text-emerald-600 dark:text-emerald-400" : req.status === "rejected" ? "text-[#a33e37]" : "text-amber-600 dark:text-amber-400"}`}>
                          {req.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#5c7066]">
                        Requested by {req.requestedByEmail} · {req.approvals.length} of {req.requiredApprovers} required approvals
                        {req.reason ? ` · "${req.reason}"` : ""}
                      </p>
                    </div>
                    {req.status === "pending" && canApprove && (
                      <div className="flex flex-col gap-2 sm:w-72">
                        <input
                          className="text-input text-xs"
                          placeholder="Approval comment (optional)"
                          value={comments[req.id] ?? ""}
                          onChange={(e) => setComments((prev) => ({ ...prev, [req.id]: e.target.value }))}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={resolveMutation.isPending}
                            onClick={() => resolveMutation.mutate({ id: req.id, decision: "approve", comment: comments[req.id] ?? "" })}
                            className="button button-primary flex-1 text-xs"
                          >
                            <CheckCircle2 size={14} /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={resolveMutation.isPending}
                            onClick={() => resolveMutation.mutate({ id: req.id, decision: "reject", comment: comments[req.id] ?? "" })}
                            className="button button-secondary flex-1 text-xs text-[#a33e37]"
                          >
                            <XCircle size={14} /> Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
