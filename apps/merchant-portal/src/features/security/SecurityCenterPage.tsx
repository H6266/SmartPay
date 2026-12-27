import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Network,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { StepUpModal } from "../../components/security/StepUpModal";
import { securityPortalApi } from "../../security-api";

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function SecurityCenterPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // MFA enrollment
  const [enrollment, setEnrollment] = useState<{
    methodId: string;
    secret: string;
    provisioningUri: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryAuthCode, setRecoveryAuthCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [removeCode, setRemoveCode] = useState("");

  // IP allowlist
  const [cidrOrIp, setCidrOrIp] = useState("");
  const [ipLabel, setIpLabel] = useState("");

  // Protection policies
  const [pendingPolicyPatch, setPendingPolicyPatch] = useState<{
    requireIndependentApproval?: boolean;
    beneficiaryCoolingOffHours?: number;
    apiKeyMaxAgeDays?: number;
  } | null>(null);
  const [coolingOffDraft, setCoolingOffDraft] = useState<string>("24");
  const [maxAgeDraft, setMaxAgeDraft] = useState<string>("90");

  const overviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaQuery = useQuery({
    queryKey: ["security-mfa-methods"],
    queryFn: securityPortalApi.getMfaMethods,
    retry: false,
  });
  const sessionsQuery = useQuery({
    queryKey: ["security-sessions"],
    queryFn: securityPortalApi.getSessions,
    retry: false,
  });
  const ipQuery = useQuery({
    queryKey: ["security-ip-allowlist"],
    queryFn: securityPortalApi.getIpAllowlist,
    retry: false,
  });
  const historyQuery = useQuery({
    queryKey: ["security-login-history"],
    queryFn: securityPortalApi.getLoginHistory,
    retry: false,
  });

  const revokeSession = useMutation({
    mutationFn: securityPortalApi.revokeSession,
    onSuccess: (res) => {
      setNotice(res.wasCurrent ? "Current session revoked." : "Device session revoked immediately.");
      void queryClient.invalidateQueries({ queryKey: ["security-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Could not revoke session."),
  });

  const revokeOthers = useMutation({
    mutationFn: securityPortalApi.revokeOtherSessions,
    onSuccess: (res) => {
      setNotice(`Signed out ${res.revokedCount} other active device session(s).`);
      void queryClient.invalidateQueries({ queryKey: ["security-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Could not sign out other devices."),
  });

  const addIp = useMutation({
    mutationFn: ({ ip, label }: { ip: string; label: string }) =>
      securityPortalApi.addIpAllowlist(ip, label),
    onSuccess: () => {
      setCidrOrIp("");
      setIpLabel("");
      setError(null);
      setNotice("IP allowlist entry added.");
      void queryClient.invalidateQueries({ queryKey: ["security-ip-allowlist"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Could not add IP entry."),
  });

  const deleteIp = useMutation({
    mutationFn: securityPortalApi.deleteIpAllowlist,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["security-ip-allowlist"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    },
  });

  async function handleStartTotp() {
    setError(null);
    setNotice(null);
    try {
      const res = await securityPortalApi.enrollTotp("Authenticator app");
      setEnrollment(res);
      setNotice("Add this secret to your authenticator app, then enter the 6-digit code to activate.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start MFA enrollment.");
    }
  }

  async function handleVerifyTotp(e: FormEvent) {
    e.preventDefault();
    if (!enrollment) return;
    setError(null);
    try {
      await securityPortalApi.verifyTotp(enrollment.methodId, totpCode.trim());
      setEnrollment(null);
      setTotpCode("");
      setNotice("Multi-factor authentication is active. Step-up verification is now enforced on sensitive actions.");
      void queryClient.invalidateQueries({ queryKey: ["security-mfa-methods"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authenticator verification failed.");
    }
  }

  async function handleGenerateRecoveryCodes(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await securityPortalApi.createRecoveryCodes(recoveryAuthCode.trim());
      setRecoveryCodes(res.codes);
      setRecoveryAuthCode("");
      setNotice(res.message);
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate recovery codes.");
    }
  }

  async function handleRemoveMfa(id: string) {
    setError(null);
    try {
      await securityPortalApi.removeMfaMethod(id, removeCode.trim());
      setRemoveCode("");
      setNotice("MFA factor removed.");
      void queryClient.invalidateQueries({ queryKey: ["security-mfa-methods"] });
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove MFA factor.");
    }
  }

  async function handlePolicyStepUpComplete(proofToken: string) {
    if (!pendingPolicyPatch) return;
    const patch = pendingPolicyPatch;
    setPendingPolicyPatch(null);
    setError(null);
    try {
      await securityPortalApi.updatePolicies(patch, proofToken);
      setNotice("Protection policies updated and recorded in the hash-chained audit ledger.");
      void queryClient.invalidateQueries({ queryKey: ["security-overview"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update protection policies.");
    }
  }

  const overview = overviewQuery.data;
  const hasVerifiedTotp = Boolean(
    mfaQuery.data?.methods.some((m) => m.methodType === "totp" && m.isVerified)
  );

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Security & Access Control"
        title="Security center"
        description="Protect accounts and transfers with authenticator MFA, instant session revocation, IP allowlisting, key rotation, and strict dual-control policies."
      />

      {overviewQuery.isError && (
        <div className="notice notice-error" role="alert">{overviewQuery.error.message}</div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300" role="status">
          <CheckCircle2 size={14} className="shrink-0" />
          {notice}
        </div>
      )}

      {/* Grounded KPI strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Authenticator MFA</p>
          <p className={`mt-1.5 text-lg font-bold ${overview?.mfaEnabled ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
            {overviewQuery.isPending ? "—" : overview?.mfaEnabled ? "Active" : "Not enrolled"}
          </p>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
            {overview?.remainingRecoveryCodes ?? 0} recovery codes left
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Active device sessions</p>
          <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {overview?.activeSessionCount ?? "—"}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            IP: {overview?.currentIp ?? "—"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">IP allowlist rules</p>
          <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {overview?.ipAllowlistCount ?? "—"}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {(overview?.ipAllowlistCount ?? 0) > 0 ? "Enforced on all workspace APIs" : "Open to authorized sessions"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">API key rotation</p>
          <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {overview ? `${overview.activeApiKeyCount} active` : "—"}
          </p>
          <p className={`mt-1 text-[11px] ${(overview?.staleApiKeyCount ?? 0) > 0 ? "text-amber-600 font-medium" : "text-slate-500"}`}>
            {overview?.staleApiKeyCount ?? 0} past {overview?.policies.apiKeyMaxAgeDays ?? 90}d policy
          </p>
        </div>
      </section>

      {/* Multi-Factor Authentication */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <KeyRound size={17} className="text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                Multi-factor authentication (TOTP)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Secrets are encrypted at rest with AES-256-GCM. Required for step-up actions once enrolled.
              </p>
            </div>
          </div>
          {!hasVerifiedTotp && !enrollment && (
            <button
              type="button"
              onClick={() => void handleStartTotp()}
              className="h-9 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Set up authenticator
            </button>
          )}
        </div>

        {mfaQuery.data && mfaQuery.data.methods.length > 0 && (
          <div className="mt-4 divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {mfaQuery.data.methods.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{m.name}</span>
                  <span className="ml-2 text-slate-500 uppercase">{m.methodType}</span>
                  <span className={`ml-2 font-medium ${m.isVerified ? "text-emerald-600" : "text-amber-600"}`}>
                    {m.isVerified ? "Verified" : "Pending"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {m.isVerified && m.methodType === "totp" && (
                    <input
                      maxLength={6}
                      inputMode="numeric"
                      value={removeCode}
                      onChange={(e) => setRemoveCode(e.target.value.replace(/\D/g, ""))}
                      placeholder="Current 6-digit code"
                      className="h-8 w-36 rounded border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRemoveMfa(m.id)}
                    className="h-8 rounded border border-slate-300 px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:hover:bg-rose-950/30"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {enrollment && (
          <form onSubmit={(e) => void handleVerifyTotp(e)} className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <p className="text-[11px] font-medium text-slate-500">Manual setup secret (Base32)</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {enrollment.secret}
                  </code>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(enrollment.secret)}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    aria-label="Copy setup secret"
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <p className="text-[11px] font-medium text-slate-500">Authenticator URI</p>
                <code className="mt-1 block truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {enrollment.provisioningUri}
                </code>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                maxLength={6}
                inputMode="numeric"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                placeholder="Enter 6-digit code"
                className="h-9 w-44 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={totpCode.length !== 6}
                className="h-9 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Verify &amp; activate
              </button>
            </div>
          </form>
        )}

        {hasVerifiedTotp && (
          <form onSubmit={(e) => void handleGenerateRecoveryCodes(e)} className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <input
              maxLength={6}
              inputMode="numeric"
              required
              value={recoveryAuthCode}
              onChange={(e) => setRecoveryAuthCode(e.target.value.replace(/\D/g, ""))}
              placeholder="6-digit code"
              className="h-8 w-36 rounded border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={recoveryAuthCode.length !== 6}
              className="h-8 rounded border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:border-emerald-500 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
            >
              Generate 8 single-use recovery codes
            </button>
          </form>
        )}

        {recoveryCodes.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              Save these recovery codes now — they will not be shown again
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {recoveryCodes.map((code) => (
                <code
                  key={code}
                  className="rounded border border-amber-200 bg-white px-2 py-1 text-center font-mono text-xs font-semibold tabular-nums text-slate-900 dark:border-amber-900/60 dark:bg-slate-950 dark:text-slate-100"
                >
                  {code}
                </code>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Transfer Protection Policies */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <ShieldCheck size={17} className="text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Transfer &amp; governance safeguards
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Changes require step-up verification and are written to the immutable audit chain.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 md:grid-cols-3 dark:border-slate-800">
          <div className="flex flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Strict dual-control approvals
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Prevents requesters (including owners) from self-approving high-value payouts.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setPendingPolicyPatch({
                  requireIndependentApproval: !(overview?.policies.requireIndependentApproval ?? true),
                })
              }
              className={`h-8 w-fit rounded-lg border px-3 text-xs font-semibold transition ${
                overview?.policies.requireIndependentApproval ?? true
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
              }`}
            >
              {overview?.policies.requireIndependentApproval ?? true
                ? "Strict (2nd approver required)"
                : "Owner override allowed"}
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
              Beneficiary cooling-off (hours)
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              Step-up required for large payouts to new beneficiaries.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={168}
                value={coolingOffDraft}
                onChange={(e) => setCoolingOffDraft(e.target.value)}
                className="h-8 w-20 rounded border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() =>
                  setPendingPolicyPatch({ beneficiaryCoolingOffHours: Number(coolingOffDraft) })
                }
                className="h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold hover:border-emerald-500 dark:border-slate-700"
              >
                Save
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
              API key maximum age (days)
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              New and rotated keys automatically expire at this limit.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                min={7}
                max={365}
                value={maxAgeDraft}
                onChange={(e) => setMaxAgeDraft(e.target.value)}
                className="h-8 w-20 rounded border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setPendingPolicyPatch({ apiKeyMaxAgeDays: Number(maxAgeDraft) })}
                className="h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold hover:border-emerald-500 dark:border-slate-700"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Active Sessions */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Laptop size={17} className="text-slate-500" />
            <div>
              <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
                Active devices &amp; sessions
              </h2>
              <p className="text-xs text-slate-500">Revoked devices lose API access immediately.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => revokeOthers.mutate()}
            disabled={revokeOthers.isPending}
            className="h-8 whitespace-nowrap rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
          >
            Sign out other devices
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-medium">Device</th>
                <th className="px-4 py-2.5 font-medium">IP address</th>
                <th className="px-4 py-2.5 font-medium">Last active</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sessionsQuery.data?.sessions.map((s) => (
                <tr key={s.id} className="h-10">
                  <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">
                    {s.deviceLabel}
                    {s.isCurrent && (
                      <span className="ml-2 text-[11px] font-semibold text-emerald-600">
                        This device
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {s.ipAddress ?? "—"}
                  </td>
                  <td className="px-4 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatDateTime(s.lastSeenAt)}
                  </td>
                  <td className="px-4 py-2">
                    <span className={s.revokedAt ? "text-rose-600 font-medium" : "text-emerald-600 font-medium"}>
                      {s.revokedAt ? "Revoked" : "Active"}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right">
                    {!s.revokedAt && (
                      <button
                        type="button"
                        onClick={() => revokeSession.mutate(s.id)}
                        className="text-xs font-medium text-rose-600 hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Merchant IP Allowlist */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <Network size={17} className="text-slate-500" />
          <div>
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Workspace IP allowlist
            </h2>
            <p className="text-xs text-slate-500">
              Your current IP is <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{ipQuery.data?.currentIp ?? "—"}</span>.
              When enabled, requests from unlisted networks are blocked and logged.
            </p>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addIp.mutate({ ip: cidrOrIp.trim(), label: ipLabel.trim() });
          }}
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input
            required
            value={cidrOrIp}
            onChange={(e) => setCidrOrIp(e.target.value)}
            placeholder={ipQuery.data?.currentIp || "196.201.4.0/24"}
            className="h-9 w-52 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            value={ipLabel}
            onChange={(e) => setIpLabel(e.target.value)}
            placeholder="Office VPN"
            className="h-9 w-48 rounded-lg border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            disabled={addIp.isPending}
            className="h-9 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
          >
            Add IP rule
          </button>
        </form>
        {(ipQuery.data?.entries.length ?? 0) > 0 && (
          <div className="mt-4 divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {ipQuery.data?.entries.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {entry.cidrOrIp}
                  </span>
                  <span className="ml-2 text-slate-500">{entry.label}</span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteIp.mutate(entry.id)}
                  className="text-rose-600 hover:text-rose-700"
                  aria-label={`Remove ${entry.cidrOrIp}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Login & Security History */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
            Sign-in &amp; security history
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-medium">Event</th>
                <th className="px-4 py-2.5 font-medium">Account</th>
                <th className="px-4 py-2.5 font-medium">Outcome</th>
                <th className="px-4 py-2.5 font-medium">IP address</th>
                <th className="px-4 py-2.5 font-medium">Correlation ID</th>
                <th className="px-4 py-2.5 font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(historyQuery.data?.events.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No sign-in security events recorded yet.
                  </td>
                </tr>
              ) : (
                historyQuery.data?.events.map((ev) => (
                  <tr key={ev.id} className="h-10">
                    <td className="px-4 py-2 capitalize text-slate-900 dark:text-slate-100">
                      {ev.event.replaceAll("_", " ")}
                    </td>
                    <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{ev.email}</td>
                    <td className={`px-4 py-2 font-medium capitalize ${ev.outcome === "denied" ? "text-rose-600" : "text-emerald-600"}`}>
                      {ev.outcome}
                    </td>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {ev.ipAddress ?? "—"}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                      {ev.correlationId?.slice(0, 14) ?? "—"}
                    </td>
                    <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                      {formatDateTime(ev.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <StepUpModal
        open={Boolean(pendingPolicyPatch)}
        actionType="security_policy_update"
        actionLabel="Update workspace security & dual-control protection policies"
        mfaEnabled={hasVerifiedTotp}
        onClose={() => setPendingPolicyPatch(null)}
        onVerified={(token) => void handlePolicyStepUpComplete(token)}
      />
    </div>
  );
}
