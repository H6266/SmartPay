import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clipboard, KeyRound, Plus, RotateCw, Shield, X } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError, portalApi, type ApiScope, type IssuedApiKey } from "../../api";
import { StepUpModal } from "../../components/security/StepUpModal";
import { securityPortalApi } from "../../security-api";
import { usePortalSession } from "../../session-context";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";

const availableScopes = [
  "payments:read",
  "payments:write",
  "refunds:read",
  "refunds:write",
  "webhooks:read",
  "webhooks:write",
  "policies:read",
  "policies:write",
  "transfers:read",
  "transfers:write",
  "chargebacks:write",
  "reconciliation:read",
  "reconciliation:write",
  "settlements:read",
  "api_keys:read",
  "api_keys:write"
] as const satisfies readonly ApiScope[];

const apiKeySchema = z.object({
  name: z.string().trim().min(1, "Enter a name for this key").max(100, "Use at most 100 characters"),
  scopes: z.array(z.enum(availableScopes)).min(1, "Select at least one permission")
});
type ApiKeyFormValues = z.infer<typeof apiKeySchema>;

const scopeLabels: Record<ApiScope, string> = {
  "payments:read": "Read payments",
  "payments:write": "Initiate and capture payments",
  "refunds:read": "Read refunds",
  "refunds:write": "Issue refunds",
  "webhooks:read": "Read webhooks",
  "webhooks:write": "Manage webhooks",
  "policies:read": "Read refund policies",
  "policies:write": "Manage refund policies",
  "transfers:read": "Read transfers",
  "transfers:write": "Create transfers",
  "chargebacks:write": "Manage chargebacks",
  "reconciliation:read": "Read reconciliation",
  "reconciliation:write": "Submit reconciliation",
  "settlements:read": "Read settlements",
  "api_keys:read": "Read API keys",
  "api_keys:write": "Manage API keys",
  "operations:read": "Read business operations",
  "operations:write": "Manage business operations",
  "risk:read": "Read risk rules and evaluations",
  "risk:write": "Manage risk rules and reviews",
  "team:read": "Read team and invitations",
  "team:write": "Manage team and approval policies",
  "approvals:read": "Read approval requests",
  "approvals:write": "Approve or reject requests",
  "identity:read": "Read identity verification",
  "identity:write": "Submit identity documents",
  "identity:review": "Review identity submissions",
  "trace:read": "Read traceability & audit chain",
  "security:write": "Manage security & IP policies"
};

function formatDate(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function ApiKeysPage() {
  const session = usePortalSession();
  const canWrite = session.scopes.includes("api_keys:write");
  const queryClient = useQueryClient();
  const [issuedKey, setIssuedKey] = useState<IssuedApiKey | null>(null);
  const [clipboardMessage, setClipboardMessage] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ kind: "rotate" | "revoke"; id: string; name: string } | null>(null);
  const [pendingStepUp, setPendingStepUp] = useState<{
    actionType: "api_key_create" | "api_key_rotate";
    actionLabel: string;
    targetId?: string | null;
    values?: ApiKeyFormValues;
  } | null>(null);
  const keysQuery = useQuery({ queryKey: ["api-keys"], queryFn: portalApi.getApiKeys });
  const auditQuery = useQuery({ queryKey: ["api-key-audit"], queryFn: portalApi.getApiKeyAudit });
  const securityOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaEnabled = securityOverviewQuery.data?.mfaEnabled ?? true;
  const createMutation = useMutation({
    mutationFn: ({ values, stepUpToken }: { values: ApiKeyFormValues; stepUpToken?: string }) =>
      portalApi.createApiKey(
        { name: values.name.trim(), scopes: values.scopes },
        session.csrfToken,
        stepUpToken
      ),
    onSuccess: async (key) => {
      setIssuedKey(key);
      setClipboardMessage("");
      setFormOpen(false);
      setPendingStepUp(null);
      reset();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] })
      ]);
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "api_key_create",
          actionLabel: `Create API key "${variables.values.name.trim()}"`,
          values: variables.values,
        });
      }
    }
  });
  const rotateMutation = useMutation({
    mutationFn: ({ id, stepUpToken }: { id: string; stepUpToken?: string }) =>
      portalApi.rotateApiKey(id, session.csrfToken, stepUpToken),
    onSuccess: async (key) => {
      setIssuedKey(key);
      setClipboardMessage("");
      setConfirmAction(null);
      setPendingStepUp(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] })
      ]);
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        const keyRow = keysQuery.data?.find((k) => k.id === variables.id);
        setConfirmAction(null);
        setPendingStepUp({
          actionType: "api_key_rotate",
          actionLabel: `Rotate API key "${keyRow?.name ?? variables.id}"`,
          targetId: variables.id,
        });
      }
    }
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => portalApi.revokeApiKey(id, session.csrfToken),
    onSuccess: async () => {
      setConfirmAction(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] })
      ]);
    }
  });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors }
  } = useForm<ApiKeyFormValues>({
    resolver: zodResolver(apiKeySchema),
    defaultValues: { name: "", scopes: [] }
  });

  function closeIssuedKey() {
    setIssuedKey(null);
    setClipboardMessage("");
    createMutation.reset();
    rotateMutation.reset();
  }

  async function copyIssuedKey() {
    if (!issuedKey) return;
    try {
      await navigator.clipboard.writeText(issuedKey.key);
      setClipboardMessage("Copied. Keep this secret secure.");
    } catch {
      setClipboardMessage("Clipboard access is unavailable. Select and copy the key manually.");
    }
  }

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="DEVELOPER"
        title="API keys"
        description="Create and manage credentials for server-to-server integrations."
        actions={canWrite ? <button className="button button-primary" onClick={() => setFormOpen((open) => !open)}>
          <Plus size={16} /> Create API key
        </button> : undefined}
      />

      <div className="notice notice-info key-security-note">
        <div className="notice-icon"><Shield size={17} /></div>
        <div><strong>Keep secret keys on your server</strong><p>SmartPay never stores or displays a key secret again after creation or rotation. Do not put keys in browser code or public repositories.</p></div>
      </div>

      {(createMutation.isError || rotateMutation.isError || revokeMutation.isError) && !pendingStepUp && (
        <div className="notice notice-error" role="alert">
          {(createMutation.error ?? rotateMutation.error ?? revokeMutation.error)?.message ?? "The API key operation failed."}
        </div>
      )}

      {formOpen && canWrite && (
        <form className="form-panel" onSubmit={handleSubmit((values) => createMutation.mutate({ values }))}>
          <div className="form-panel-heading"><div><h2>Create a key</h2><p>Choose only the permissions this integration needs.</p></div><button type="button" className="icon-button" aria-label="Close create form" onClick={() => setFormOpen(false)}><X size={17} /></button></div>
          <label className="field-label" htmlFor="api-key-name">Key name</label>
          <input id="api-key-name" className="text-input" placeholder="e.g. Production checkout service" maxLength={100} {...register("name")} />
          {errors.name && <span className="field-error">{errors.name.message}</span>}
          <fieldset className="scope-fieldset">
            <legend>Permissions</legend>
            <div className="scope-grid">
              {availableScopes.filter((scope) => session.scopes.includes(scope)).map((scope) => (
                <label key={scope} className="scope-option">
                  <input type="checkbox" value={scope} {...register("scopes")} />
                  <span><strong>{scopeLabels[scope]}</strong><small>{scope}</small></span>
                </label>
              ))}
            </div>
            {errors.scopes && <span className="field-error">{errors.scopes.message}</span>}
          </fieldset>
          <div className="form-actions"><span>Permissions are enforced by SmartPay on every request.</span><button className="button button-primary" type="submit" disabled={createMutation.isPending}>{createMutation.isPending ? "Creating…" : "Create key"}</button></div>
        </form>
      )}

      <section className="data-card">
        <div className="data-card-heading"><div><h2>Credentials</h2><p>Manage your merchant’s server-side credentials. Secrets are never included in this list.</p></div><span className="count-badge">{keysQuery.data
          ? `${keysQuery.data.filter((key) => key.status === "active").length} active · ${keysQuery.data.length} total`
          : "Loading keys"}</span></div>
        {keysQuery.isPending && <div className="table-state">Loading API keys…</div>}
        {keysQuery.isError && <div className="table-state table-error" role="alert">{keysQuery.error.message}</div>}
        {keysQuery.data && keysQuery.data.length === 0 && <div className="table-state">No API keys have been created for this merchant.</div>}
        {keysQuery.data && keysQuery.data.length > 0 && (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Key prefix</th><th>Permissions</th><th>Status</th><th>Last used</th><th>Actions</th></tr></thead>
              <tbody>
                {keysQuery.data.map((key) => (
                  <tr key={key.id}>
                    <td><strong>{key.name}</strong><small>Created {formatDate(key.created_at)}</small></td>
                    <td><code>{key.key_prefix}…</code></td>
                    <td><span className="scope-count">{key.scopes.length} permissions</span></td>
                    <td><StatusBadge status={key.status} /></td>
                    <td>{formatDate(key.last_used_at)}</td>
                    <td className="row-actions">
                      {canWrite && key.status === "active" && (
                        confirmAction?.id === key.id ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-600 dark:text-slate-300">
                              {confirmAction.kind === "rotate" ? "Rotate secret now?" : "Revoke permanently?"}
                            </span>
                            <button
                              type="button"
                              className={confirmAction.kind === "rotate" ? "text-action" : "text-action text-danger"}
                              disabled={rotateMutation.isPending || revokeMutation.isPending}
                              onClick={() => {
                                if (confirmAction.kind === "rotate") {
                                  rotateMutation.mutate({ id: key.id });
                                } else {
                                  revokeMutation.mutate(key.id);
                                }
                              }}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="text-action"
                              onClick={() => setConfirmAction(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              className="text-action"
                              disabled={rotateMutation.isPending}
                              onClick={() => setConfirmAction({ kind: "rotate", id: key.id, name: key.name })}
                            >
                              <RotateCw size={14} /> Rotate
                            </button>
                            <button
                              className="text-action text-danger"
                              disabled={revokeMutation.isPending}
                              onClick={() => setConfirmAction({ kind: "revoke", id: key.id, name: key.name })}
                            >
                              Revoke
                            </button>
                          </>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="data-card audit-card">
        <div className="data-card-heading"><div><h2>Key activity</h2><p>Recent creation, rotation, and revocation events.</p></div></div>
        {auditQuery.isPending && <div className="table-state">Loading key activity…</div>}
        {auditQuery.isError && <div className="table-state table-error" role="alert">{auditQuery.error.message}</div>}
        {auditQuery.data && auditQuery.data.length === 0 && <div className="table-state">No key lifecycle events are recorded yet.</div>}
        {auditQuery.data && auditQuery.data.length > 0 && (
          <div className="responsive-table-wrap">
            <table className="data-table audit-table">
              <thead><tr><th>Action</th><th>Actor</th><th>Credential</th><th>Time</th><th>Request</th></tr></thead>
              <tbody>{auditQuery.data.map((event) => (
                <tr key={event.id}>
                  <td><StatusBadge status={event.action} /></td>
                  <td>{event.actor_user_id ? "Portal user" : "API credential"}</td>
                  <td><code>{event.api_key_id.slice(0, 8)}…</code></td>
                  <td>{formatDate(event.created_at)}</td>
                  <td><code>{event.correlation_id?.slice(0, 8) ?? "—"}</code></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {issuedKey && (
        <div className="modal-backdrop" role="presentation">
          <section className="secret-dialog" role="dialog" aria-modal="true" aria-labelledby="issued-key-title">
            <button className="secret-close icon-button" aria-label="Close and clear secret" onClick={closeIssuedKey}><X size={18} /></button>
            <div className="secret-icon"><KeyRound size={20} /></div>
            <div className="eyebrow">ONE-TIME SECRET</div>
            <h2 id="issued-key-title">Copy your API key now</h2>
            <p>This secret will not be shown again. Store it in your server-side secret manager, never in browser storage.</p>
            <label className="field-label" htmlFor="issued-api-key">Secret key</label>
            <div className="secret-value-row"><input id="issued-api-key" className="text-input secret-value" readOnly value={issuedKey.key} onFocus={(event) => event.currentTarget.select()} /><button className="button button-secondary" onClick={() => void copyIssuedKey()}><Clipboard size={15} /> Copy</button></div>
            {clipboardMessage && <div className="copy-feedback" role="status">{clipboardMessage}</div>}
            <button className="button button-primary secret-done" onClick={closeIssuedKey}><Check size={16} /> I have saved it</button>
          </section>
        </div>
      )}
      <StepUpModal
        open={Boolean(pendingStepUp)}
        actionType={pendingStepUp?.actionType ?? "api_key_create"}
        actionLabel={pendingStepUp?.actionLabel ?? "Verify identity"}
        targetId={pendingStepUp?.targetId}
        mfaEnabled={mfaEnabled}
        onClose={() => setPendingStepUp(null)}
        onVerified={(proofToken) => {
          const action = pendingStepUp;
          setPendingStepUp(null);
          if (!action) return;
          if (action.actionType === "api_key_create" && action.values) {
            createMutation.mutate({ values: action.values, stepUpToken: proofToken });
          } else if (action.actionType === "api_key_rotate" && action.targetId) {
            rotateMutation.mutate({ id: action.targetId, stepUpToken: proofToken });
          }
        }}
      />
    </div>
  );
}
