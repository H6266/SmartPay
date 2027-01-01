import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Plus,
  RotateCw,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { ApiError, portalApi, type ApiScope, type IssuedApiKey } from "../../api";
import { StepUpModal } from "../security/StepUpModal";
import { securityPortalApi } from "../../security-api";
import { usePortalSession } from "../../session-context";

interface ApiKeyStudioProps {
  baseUrl: string;
  onLoadKeyIntoExplorer: (rawKey: string, endpointId?: string) => void;
}

const ALL_STUDIO_SCOPES: Array<{ scope: ApiScope; label: string; group: string }> = [
  { scope: "payments:read", label: "Read payments & invoices", group: "Core payments" },
  { scope: "payments:write", label: "Create payments & invoices", group: "Core payments" },
  { scope: "refunds:read", label: "Read refunds", group: "Core payments" },
  { scope: "refunds:write", label: "Issue refunds", group: "Core payments" },
  { scope: "transfers:read", label: "Read transfers", group: "Treasury" },
  { scope: "transfers:write", label: "Create transfers", group: "Treasury" },
  { scope: "settlements:read", label: "Read settlements", group: "Treasury" },
  { scope: "reconciliation:read", label: "Read reconciliation", group: "Treasury" },
  { scope: "reconciliation:write", label: "Submit reconciliation", group: "Treasury" },
  { scope: "webhooks:read", label: "Read webhooks", group: "Developer" },
  { scope: "webhooks:write", label: "Manage webhooks", group: "Developer" },
  { scope: "policies:read", label: "Read policies", group: "Controls" },
  { scope: "policies:write", label: "Manage policies", group: "Controls" },
  { scope: "chargebacks:write", label: "Manage chargebacks", group: "Controls" },
  { scope: "risk:read", label: "Read risk rules", group: "Controls" },
  { scope: "risk:write", label: "Manage risk rules", group: "Controls" },
  { scope: "trace:read", label: "Read audit chain", group: "Controls" },
  { scope: "api_keys:read", label: "Read API keys", group: "Developer" },
  { scope: "api_keys:write", label: "Manage API keys", group: "Developer" },
];

type PresetId = "readonly" | "payments_invoices" | "full" | "custom";

const PRESETS: Array<{ id: PresetId; label: string; description: string; scopes: ApiScope[] }> = [
  {
    id: "readonly",
    label: "Read-only",
    description: "Inspect balances, payments, invoices, settlements, and webhooks",
    scopes: ["payments:read", "refunds:read", "transfers:read", "settlements:read", "webhooks:read"],
  },
  {
    id: "payments_invoices",
    label: "Payments & Invoices",
    description: "Charge customers, create/issue invoices, and listen to webhooks",
    scopes: ["payments:read", "payments:write", "refunds:read", "refunds:write", "webhooks:read"],
  },
  {
    id: "full",
    label: "Full Integration",
    description: "All permitted payment, invoice, treasury, and webhook scopes",
    scopes: [
      "payments:read",
      "payments:write",
      "refunds:read",
      "refunds:write",
      "transfers:read",
      "transfers:write",
      "settlements:read",
      "reconciliation:read",
      "webhooks:read",
      "webhooks:write",
      "policies:read",
      "trace:read",
    ],
  },
  {
    id: "custom",
    label: "Custom",
    description: "Choose exact permissions below",
    scopes: [],
  },
];

const EXPIRY_OPTIONS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days (recommended)" },
  { days: 180, label: "180 days" },
  { days: 365, label: "1 year" },
];

function formatDate(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

export function ApiKeyStudio({ baseUrl, onLoadKeyIntoExplorer }: ApiKeyStudioProps) {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const canRead = session.scopes.includes("api_keys:read");
  const canWrite = session.scopes.includes("api_keys:write");

  const allowedScopes = useMemo(
    () => ALL_STUDIO_SCOPES.filter((item) => session.scopes.includes(item.scope)),
    [session.scopes]
  );
  const allowedScopeSet = useMemo(
    () => new Set<ApiScope>(allowedScopes.map((item) => item.scope)),
    [allowedScopes]
  );

  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(90);
  const [preset, setPreset] = useState<PresetId>("payments_invoices");
  const [selectedScopes, setSelectedScopes] = useState<ApiScope[]>(() => {
    const initial = PRESETS[1].scopes.filter((s) => session.scopes.includes(s));
    return initial.length > 0 ? initial : allowedScopes.slice(0, 1).map((s) => s.scope);
  });
  const [formError, setFormError] = useState<string | null>(null);

  // Secret kept strictly in React state memory; cleared when user dismisses.
  const [issuedKey, setIssuedKey] = useState<IssuedApiKey | null>(null);
  const [snippetTab, setSnippetTab] = useState<"env" | "bearer" | "xapikey" | "invoices" | "account">("invoices");
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "rotate" | "revoke";
    id: string;
    name: string;
  } | null>(null);
  const [pendingStepUp, setPendingStepUp] = useState<{
    actionType: "api_key_create" | "api_key_rotate";
    actionLabel: string;
    targetId?: string | null;
    payload?: { name: string; scopes: ApiScope[]; expiresInDays: number };
  } | null>(null);

  const keysQuery = useQuery({
    queryKey: ["api-keys"],
    queryFn: portalApi.getApiKeys,
    enabled: canRead,
  });

  const securityOverviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: securityPortalApi.getOverview,
    retry: false,
  });
  const mfaEnabled = securityOverviewQuery.data?.mfaEnabled ?? true;

  const createMutation = useMutation({
    mutationFn: ({
      payload,
      stepUpToken,
    }: {
      payload: { name: string; scopes: ApiScope[]; expiresInDays: number };
      stepUpToken?: string;
    }) => portalApi.createApiKey(payload, session.csrfToken, stepUpToken),
    onSuccess: async (key) => {
      setIssuedKey(key);
      setName("");
      setFormError(null);
      setPendingStepUp(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] }),
      ]);
    },
    onError: (err, variables) => {
      if (err instanceof ApiError && err.code === "step_up_required") {
        setPendingStepUp({
          actionType: "api_key_create",
          actionLabel: `Create API key "${variables.payload.name}"`,
          payload: variables.payload,
        });
        return;
      }
      setFormError(err instanceof Error ? err.message : "Could not create API key.");
    },
  });

  const rotateMutation = useMutation({
    mutationFn: ({ id, stepUpToken }: { id: string; stepUpToken?: string }) =>
      portalApi.rotateApiKey(id, session.csrfToken, stepUpToken),
    onSuccess: async (key) => {
      setIssuedKey(key);
      setConfirmAction(null);
      setPendingStepUp(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] }),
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
        return;
      }
      setFormError(err instanceof Error ? err.message : "Could not rotate API key.");
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => portalApi.revokeApiKey(id, session.csrfToken),
    onSuccess: async () => {
      setConfirmAction(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
        queryClient.invalidateQueries({ queryKey: ["api-key-audit"] }),
      ]);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : "Could not revoke API key.");
    },
  });

  const copyValue = async (tag: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTag(tag);
      window.setTimeout(() => setCopiedTag((prev) => (prev === tag ? null : prev)), 1800);
    } catch {
      setFormError("Clipboard access was blocked by the browser. Select the text and copy manually.");
    }
  };

  const applyPreset = (id: PresetId) => {
    setPreset(id);
    if (id === "custom") return;
    const def = PRESETS.find((p) => p.id === id);
    if (!def) return;
    const valid = def.scopes.filter((s) => allowedScopeSet.has(s));
    setSelectedScopes(valid);
  };

  const toggleScope = (scope: ApiScope) => {
    setPreset("custom");
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope]
    );
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Enter a descriptive name for this API key.");
      return;
    }
    if (selectedScopes.length === 0) {
      setFormError("Select at least one permission scope.");
      return;
    }
    createMutation.mutate({
      payload: {
        name: trimmed,
        scopes: selectedScopes,
        expiresInDays,
      },
    });
  };

  const externalSnippets = useMemo(() => {
    if (!issuedKey) return null;
    const raw = issuedKey.key;
    return {
      env: `SMARTPAY_BASE_URL=${baseUrl}\nSMARTPAY_API_KEY=${raw}`,
      bearer: `Authorization: Bearer ${raw}`,
      xapikey: `X-API-Key: ${raw}`,
      invoices: `curl -X GET "${baseUrl}/v1/invoices?limit=20" \\\n  -H "Authorization: Bearer ${raw}"`,
      account: `curl -X GET "${baseUrl}/v1/account" \\\n  -H "X-API-Key: ${raw}"`,
    };
  }, [issuedKey, baseUrl]);

  const activeCount = (keysQuery.data ?? []).filter((k) => k.status === "active").length;

  return (
    <div className="space-y-5">
      <div className="developer-heading">
        <div>
          <span>CREDENTIALS &amp; EXTERNAL ACCESS</span>
          <h1>API Keys Studio</h1>
          <p>
            Create scoped secret keys from scratch, copy ready-to-paste snippets for external
            systems (ERP, billing, mobile apps, or servers), and test them directly in the Explorer.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2 text-xs text-slate-300">
          <KeyRound size={14} className="text-emerald-400" />
          <span className="tabular-nums font-semibold text-white">{activeCount}</span> active key
          {activeCount === 1 ? "" : "s"}
        </div>
      </div>

      {!canRead ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-200">
          Your current role does not include <code className="font-mono">api_keys:read</code>.
          Ask a workspace owner or admin for developer access.
        </div>
      ) : (
        <>
          {/* One-time secret reveal & copy hub */}
          {issuedKey && externalSnippets && (
            <section
              className="rounded-xl border border-emerald-500/50 bg-emerald-950/30 p-5 space-y-4"
              role="region"
              aria-label="New API key created"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <ShieldCheck size={14} /> API key created — copy and store it now
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-white">{issuedKey.name}</h2>
                  <p className="text-xs text-slate-300">
                    For security, this secret is shown only once and is never saved in your browser.
                    {issuedKey.expiresAt ? ` Expires ${formatDate(issuedKey.expiresAt)}.` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIssuedKey(null)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  <X size={13} /> I have saved it
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/30 bg-black/50 p-3">
                <code className="flex-1 min-w-[200px] break-all font-mono text-sm font-semibold text-emerald-300">
                  {issuedKey.key}
                </code>
                <button
                  type="button"
                  onClick={() => void copyValue("raw-key", issuedKey.key)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {copiedTag === "raw-key" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedTag === "raw-key" ? "Copied key" : "Copy API key"}
                </button>
                <button
                  type="button"
                  onClick={() => onLoadKeyIntoExplorer(issuedKey.key, "listInvoices")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                >
                  <Terminal size={14} /> Load into Explorer
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1">
                    {(
                      [
                        { id: "invoices", label: "cURL: Invoices" },
                        { id: "account", label: "cURL: Account" },
                        { id: "env", label: ".env config" },
                        { id: "bearer", label: "Bearer header" },
                        { id: "xapikey", label: "X-API-Key header" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSnippetTab(tab.id)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                          snippetTab === tab.id
                            ? "bg-emerald-600 text-white"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(`snip-${snippetTab}`, externalSnippets[snippetTab])}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-emerald-500/50"
                  >
                    {copiedTag === `snip-${snippetTab}` ? <Check size={12} /> : <Copy size={12} />}
                    {copiedTag === `snip-${snippetTab}` ? "Copied" : "Copy snippet"}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-black/60 p-3.5 font-mono text-xs leading-relaxed text-cyan-100">
                  {externalSnippets[snippetTab]}
                </pre>
              </div>
            </section>
          )}

          {/* Create API key from scratch */}
          {canWrite && (
            <form
              onSubmit={handleCreate}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 space-y-5"
            >
              <div>
                <h2 className="text-sm font-semibold text-white">Create a new API key</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Give external systems only the permissions they need. Keys are SHA-256 hashed at
                  rest and can be rotated or revoked anytime.
                </p>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <label className="md:col-span-2 block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-300">
                    Key name *
                  </span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Accounting ERP sync, Storefront checkout, Invoice bot"
                    maxLength={100}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
                    required
                  />
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-300">
                    Expiration
                  </span>
                  <select
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.days} value={opt.days}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-slate-300">Permission preset</span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {PRESETS.map((p) => {
                    const active = preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className={`rounded-lg border p-3 text-left transition ${
                          active
                            ? "border-emerald-500/60 bg-emerald-500/10"
                            : "border-slate-800 bg-slate-900/70 hover:border-slate-700"
                        }`}
                      >
                        <div className="text-xs font-semibold text-white">{p.label}</div>
                        <p className="mt-1 text-[11px] leading-snug text-slate-400">
                          {p.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    Scopes ({selectedScopes.length} selected)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Filtered to your workspace role
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {allowedScopes.map((item) => {
                    const checked = selectedScopes.includes(item.scope);
                    return (
                      <label
                        key={item.scope}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition ${
                          checked
                            ? "border-emerald-500/40 bg-emerald-500/10"
                            : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(item.scope)}
                          className="mt-0.5 accent-emerald-500"
                        />
                        <span className="min-w-0">
                          <span className="block font-mono text-[11px] font-semibold text-slate-100">
                            {item.scope}
                          </span>
                          <span className="block text-[11px] text-slate-400">{item.label}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
                <p className="text-[11px] text-slate-400">
                  Tip: Use <code className="font-mono text-emerald-300">payments:read</code> +{" "}
                  <code className="font-mono text-emerald-300">payments:write</code> to automate
                  invoices via <code className="font-mono text-slate-200">POST /v1/invoices</code>.
                </p>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Plus size={14} />
                  {createMutation.isPending ? "Generating key…" : "Generate API key"}
                </button>
              </div>
            </form>
          )}

          {/* Existing keys table */}
          <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-white">Your workspace API keys</h2>
                <p className="text-[11px] text-slate-400">
                  Rotate compromised keys immediately; old secrets stop working right away.
                </p>
              </div>
            </div>

            {keysQuery.isPending && (
              <div className="p-6 text-center text-xs text-slate-400">Loading API keys…</div>
            )}
            {keysQuery.isError && (
              <div className="p-6 text-center text-xs text-rose-300">
                Could not load API keys.
              </div>
            )}
            {keysQuery.data && keysQuery.data.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-400">
                No API keys yet. Create your first key above to connect an external system.
              </div>
            )}
            {keysQuery.data && keysQuery.data.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-5 py-3">Name &amp; prefix</th>
                      <th className="px-4 py-3">Scopes</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Expires</th>
                      <th className="px-4 py-3">Last used</th>
                      {canWrite && <th className="px-5 py-3 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {keysQuery.data.map((key) => {
                      const isActive = key.status === "active";
                      const isConfirming = confirmAction?.id === key.id;
                      return (
                        <tr key={key.id} className="hover:bg-white/[0.02]">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-white">{key.name}</div>
                            <code className="font-mono text-[11px] text-slate-400">
                              {key.key_prefix}••••••••
                            </code>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-mono text-[11px] text-slate-300">
                              {key.scopes.length} scope{key.scopes.length === 1 ? "" : "s"}
                            </span>
                            <div className="mt-0.5 max-w-[220px] truncate text-[10px] text-slate-500">
                              {key.scopes.join(", ")}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                key.status === "active"
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : key.status === "expired"
                                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                    : "border-slate-700 bg-slate-800 text-slate-400"
                              }`}
                            >
                              {key.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-300">
                            {formatDate(key.expires_at)}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-400">
                            {formatDate(key.last_used_at)}
                          </td>
                          {canWrite && (
                            <td className="px-5 py-3 text-right whitespace-nowrap">
                              {isActive && !isConfirming && (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmAction({
                                        kind: "rotate",
                                        id: key.id,
                                        name: key.name,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:border-emerald-500/50"
                                  >
                                    <RotateCw size={11} /> Rotate
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmAction({
                                        kind: "revoke",
                                        id: key.id,
                                        name: key.name,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-rose-500/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/10"
                                  >
                                    <Trash2 size={11} /> Revoke
                                  </button>
                                </div>
                              )}
                              {isConfirming && (
                                <div className="inline-flex items-center gap-2">
                                  <span className="text-[11px] text-amber-200">
                                    {confirmAction.kind === "rotate"
                                      ? "Rotate now?"
                                      : "Revoke permanently?"}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={rotateMutation.isPending || revokeMutation.isPending}
                                    onClick={() => {
                                      if (confirmAction.kind === "rotate") {
                                        rotateMutation.mutate({ id: key.id });
                                      } else {
                                        revokeMutation.mutate(key.id);
                                      }
                                    }}
                                    className={`rounded px-2.5 py-1 text-[11px] font-semibold text-white ${
                                      confirmAction.kind === "rotate"
                                        ? "bg-emerald-600 hover:bg-emerald-500"
                                        : "bg-rose-600 hover:bg-rose-500"
                                    }`}
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction(null)}
                                    className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <StepUpModal
        open={Boolean(pendingStepUp)}
        actionType={pendingStepUp?.actionType ?? "api_key_create"}
        actionLabel={pendingStepUp?.actionLabel ?? "Verify identity"}
        targetId={pendingStepUp?.targetId}
        mfaEnabled={mfaEnabled}
        onClose={() => setPendingStepUp(null)}
        onVerified={(proofToken) => {
          if (!pendingStepUp) return;
          if (pendingStepUp.actionType === "api_key_create" && pendingStepUp.payload) {
            createMutation.mutate({ payload: pendingStepUp.payload, stepUpToken: proofToken });
          } else if (pendingStepUp.actionType === "api_key_rotate" && pendingStepUp.targetId) {
            rotateMutation.mutate({ id: pendingStepUp.targetId, stepUpToken: proofToken });
          }
        }}
      />
    </div>
  );
}
