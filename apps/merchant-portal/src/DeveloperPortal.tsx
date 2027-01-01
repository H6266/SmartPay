import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Braces,
  Check,
  Code2,
  Copy,
  Download,
  KeyRound,
  Lock,
  Play,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Webhook,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ApiKeyStudio } from "./components/developer/ApiKeyStudio";
import { getFirebaseIdToken } from "./lib/firebase";
import { usePortalSession } from "./session-context";

type DeveloperTab = "overview" | "keys" | "explorer" | "webhooks-lab";
type SnippetLang = "curl" | "node" | "python";

interface OpenApiOperation {
  operationId?: string;
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Array<Record<string, unknown>>;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    schema?: { example?: string };
  }>;
  requestBody?: {
    content?: {
      "application/json"?: {
        example?: Record<string, unknown>;
      };
    };
  };
}

interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, OpenApiOperation>>;
}

interface ExplorerEndpoint {
  id: string;
  group: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  summary: string;
  description: string;
  isPublic: boolean;
  supportsIdempotency: boolean;
  pathParams: string[];
  queryDefaults: Record<string, string>;
  sampleBody?: Record<string, unknown>;
}

const METHOD_BADGE: Record<string, string> = {
  GET: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  POST: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  PATCH: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  DELETE: "bg-rose-500/15 text-rose-400 border-rose-500/30",
};

function extractEndpointsFromSpec(spec: OpenApiDocument | undefined): ExplorerEndpoint[] {
  if (!spec?.paths) return [];
  const items: ExplorerEndpoint[] = [];
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [rawMethod, op] of Object.entries(methods)) {
      const method = rawMethod.toUpperCase() as ExplorerEndpoint["method"];
      if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) continue;
      const params = op.parameters ?? [];
      const pathParams = params.filter((p) => p.in === "path").map((p) => p.name);
      const queryDefaults: Record<string, string> = {};
      for (const p of params) {
        if (p.in === "query") {
          queryDefaults[p.name] = p.schema?.example ?? "";
        }
      }
      const supportsIdempotency = params.some(
        (p) => p.in === "header" && p.name.toLowerCase() === "idempotency-key"
      );
      items.push({
        id: op.operationId ?? `${method}_${path}`,
        group: op.tags?.[0] ?? "General",
        method,
        path,
        summary: op.summary ?? path,
        description: op.description ?? "",
        isPublic: !op.security || op.security.length === 0,
        supportsIdempotency,
        pathParams,
        queryDefaults,
        sampleBody: op.requestBody?.content?.["application/json"]?.example,
      });
    }
  }
  return items;
}

function buildResolvedPath(
  ep: ExplorerEndpoint,
  pathValues: Record<string, string>,
  queryValues: Record<string, string>
): string {
  let out = ep.path;
  for (const param of ep.pathParams) {
    const val = (pathValues[param] ?? "").trim() || `example_${param}`;
    out = out.replace(`{${param}}`, encodeURIComponent(val));
  }
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(queryValues)) {
    if (value.trim()) qs.set(key, value.trim());
  }
  const qStr = qs.toString();
  return qStr ? `${out}?${qStr}` : out;
}

function generateSnippet(
  lang: SnippetLang,
  baseUrl: string,
  ep: ExplorerEndpoint,
  resolvedPath: string,
  bodyText: string,
  idempotencyKey: string
): string {
  const fullUrl = `${baseUrl}${resolvedPath}`;
  const hasBody = (ep.method === "POST" || ep.method === "PATCH") && bodyText.trim().length > 0;
  const authHeader = !ep.isPublic;

  if (lang === "curl") {
    const lines = [`curl -X ${ep.method} "${fullUrl}"`];
    if (authHeader) lines.push(`  -H "Authorization: Bearer era_test_YOUR_API_KEY"`);
    if (ep.supportsIdempotency && idempotencyKey.trim()) {
      lines.push(`  -H "Idempotency-Key: ${idempotencyKey.trim()}"`);
    }
    if (hasBody) {
      lines.push(`  -H "Content-Type: application/json"`);
      lines.push(`  -d '${bodyText.replace(/'/g, "'\\''")}'`);
    }
    return lines.join(" \\\n");
  }

  if (lang === "node") {
    const headers: Record<string, string> = {};
    if (authHeader) headers.Authorization = "Bearer era_test_YOUR_API_KEY";
    if (ep.supportsIdempotency && idempotencyKey.trim()) {
      headers["Idempotency-Key"] = idempotencyKey.trim();
    }
    if (hasBody) headers["Content-Type"] = "application/json";
    return [
      `const response = await fetch("${fullUrl}", {`,
      `  method: "${ep.method}",`,
      ...(Object.keys(headers).length
        ? [`  headers: ${JSON.stringify(headers, null, 2).replace(/\n/g, "\n  ")},`]
        : []),
      ...(hasBody ? [`  body: JSON.stringify(${bodyText.trim()}),`] : []),
      `});`,
      `const data = await response.json();`,
      `console.log(response.status, data);`,
    ].join("\n");
  }

  const pyHeaders: string[] = [];
  if (authHeader) pyHeaders.push(`    "Authorization": "Bearer era_test_YOUR_API_KEY",`);
  if (ep.supportsIdempotency && idempotencyKey.trim()) {
    pyHeaders.push(`    "Idempotency-Key": "${idempotencyKey.trim()}",`);
  }
  return [
    `import requests`,
    ``,
    `url = "${fullUrl}"`,
    ...(pyHeaders.length ? [`headers = {\n${pyHeaders.join("\n")}\n}`] : []),
    ...(hasBody ? [`payload = ${bodyText.trim().replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False").replace(/\bnull\b/g, "None")}`] : []),
    `res = requests.${ep.method.toLowerCase()}(url${pyHeaders.length ? ", headers=headers" : ""}${hasBody ? ", json=payload" : ""})`,
    `print(res.status_code, res.json())`,
  ].join("\n");
}

export default function DeveloperPortal() {
  const session = usePortalSession();
  const canReadKeys = session.scopes.includes("api_keys:read");
  const canReadWebhooks = session.scopes.includes("webhooks:read");

  const [activeTab, setActiveTab] = useState<DeveloperTab>("overview");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>("balances");
  const [pathValues, setPathValues] = useState<Record<string, string>>({});
  const [queryValues, setQueryValues] = useState<Record<string, string>>({});
  const [bodyText, setBodyText] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  // Optional in-memory API key for testing external credentials (never persisted to web storage).
  const [customApiKey, setCustomApiKey] = useState("");
  const [snippetLang, setSnippetLang] = useState<SnippetLang>("curl");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [requestPending, setRequestPending] = useState(false);
  const [responseState, setResponseState] = useState<{
    status: number;
    durationMs: number;
    correlationId: string | null;
    body: string;
  } | null>(null);

  // Webhook Signature Lab state
  const [whPayload, setWhPayload] = useState(
    '{"id":"evt_demo_001","type":"payment.captured","data":{"amountMinor":25000,"currency":"USD"}}'
  );
  const [whSecret, setWhSecret] = useState("");
  const [whHeader, setWhHeader] = useState("");
  const [whResult, setWhResult] = useState<string | null>(null);
  const [whLoading, setWhLoading] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const readinessQuery = useQuery({
    queryKey: ["developer-readiness"],
    queryFn: async () => {
      const response = await fetch("/ready", { credentials: "include" });
      const readiness = (await response.json()) as {
        status: "ready" | "not_ready";
        service: string;
        checks: Record<string, string>;
      };
      if (!response.ok && readiness.status !== "not_ready") {
        throw new Error(`SmartPay readiness returned ${response.status}`);
      }
      return readiness;
    },
    retry: false,
  });

  const openApiQuery = useQuery({
    queryKey: ["developer-openapi-spec"],
    queryFn: async () => {
      const res = await fetch("/v1/openapi.json");
      if (!res.ok) throw new Error("Unable to load OpenAPI specification.");
      return (await res.json()) as OpenApiDocument;
    },
    staleTime: 60_000,
    retry: false,
  });

  const endpoints = useMemo(() => extractEndpointsFromSpec(openApiQuery.data), [openApiQuery.data]);

  const groupedEndpoints = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = term
      ? endpoints.filter(
          (e) =>
            e.path.toLowerCase().includes(term) ||
            e.summary.toLowerCase().includes(term) ||
            e.group.toLowerCase().includes(term) ||
            e.method.toLowerCase().includes(term)
        )
      : endpoints;

    const groups = new Map<string, ExplorerEndpoint[]>();
    for (const ep of filtered) {
      const list = groups.get(ep.group) ?? [];
      list.push(ep);
      groups.set(ep.group, list);
    }
    return Array.from(groups.entries());
  }, [endpoints, search]);

  const selectedEndpoint = useMemo(
    () => endpoints.find((e) => e.id === selectedId) ?? endpoints[0] ?? null,
    [endpoints, selectedId]
  );

  useEffect(() => {
    if (!selectedEndpoint) return;
    setPathValues({});
    setQueryValues({ ...selectedEndpoint.queryDefaults });
    setBodyText(
      selectedEndpoint.sampleBody ? JSON.stringify(selectedEndpoint.sampleBody, null, 2) : ""
    );
    setIdempotencyKey(
      selectedEndpoint.supportsIdempotency
        ? `demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
        : ""
    );
    setResponseState(null);
  }, [selectedEndpoint?.id]);

  useEffect(() => {
    if (!copiedKey) return;
    const t = window.setTimeout(() => setCopiedKey(null), 1800);
    return () => window.clearTimeout(t);
  }, [copiedKey]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
    } catch {
      // Clipboard may be restricted in sandboxed browsers.
    }
  };

  const resolvedPath = selectedEndpoint
    ? buildResolvedPath(selectedEndpoint, pathValues, queryValues)
    : "/v1";

  const codeSnippet = selectedEndpoint
    ? generateSnippet(snippetLang, origin, selectedEndpoint, resolvedPath, bodyText, idempotencyKey)
    : "";

  const handleSendRequest = async () => {
    if (!selectedEndpoint) return;
    setRequestPending(true);
    const started = performance.now();
    try {
      const headers: Record<string, string> = {};
      if (!selectedEndpoint.isPublic) {
        if (customApiKey.trim()) {
          headers["X-API-Key"] = customApiKey.trim();
        } else {
          const idToken = await getFirebaseIdToken();
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          if (session.selectedMerchantId) {
            headers["X-Merchant-Id"] = session.selectedMerchantId;
          }
        }
      }
      if (selectedEndpoint.supportsIdempotency && idempotencyKey.trim()) {
        headers["Idempotency-Key"] = idempotencyKey.trim();
      }

      const init: RequestInit = { method: selectedEndpoint.method, headers };
      if ((selectedEndpoint.method === "POST" || selectedEndpoint.method === "PATCH") && bodyText.trim()) {
        headers["Content-Type"] = "application/json";
        init.body = bodyText;
      }

      const res = await fetch(resolvedPath, init);
      const text = await res.text();
      let pretty = text;
      try {
        pretty = text ? JSON.stringify(JSON.parse(text), null, 2) : "(empty response)";
      } catch {
        // Leave non-JSON body raw.
      }
      setResponseState({
        status: res.status,
        durationMs: Math.round(performance.now() - started),
        correlationId: res.headers.get("x-correlation-id"),
        body: pretty,
      });
    } catch (err) {
      setResponseState({
        status: 0,
        durationMs: Math.round(performance.now() - started),
        correlationId: null,
        body: err instanceof Error ? err.message : "Request failed.",
      });
    } finally {
      setRequestPending(false);
    }
  };

  const handleVerifySignature = async () => {
    setWhLoading(true);
    setWhResult(null);
    try {
      const res = await fetch("/v1/webhooks/verify-signature", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payload: whPayload,
          signatureHeader: whHeader,
          secret: whSecret,
          toleranceSeconds: 300,
        }),
      });
      const json = await res.json();
      setWhResult(JSON.stringify(json, null, 2));
    } catch (err) {
      setWhResult(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setWhLoading(false);
    }
  };

  const environmentLabel =
    session.environment === "unknown"
      ? "Not configured"
      : session.environment === "sandbox"
        ? "Sandbox"
        : "Live";

  return (
    <div className="developer-shell">
      <aside className="developer-sidebar">
        <Link className="developer-brand" to="/">
          <span className="brand-mark">S</span>
          <strong>SmartPay</strong>
          <small>DEVELOPERS</small>
        </Link>
        <nav aria-label="Developer navigation">
          <button
            type="button"
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === "overview"
                ? "developer-nav-active"
                : "text-slate-300 hover:bg-white/5 hover:text-white"
            }`}
            onClick={() => setActiveTab("overview")}
          >
            <Activity size={16} /> Overview
          </button>
          <button
            type="button"
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === "keys"
                ? "developer-nav-active"
                : "text-slate-300 hover:bg-white/5 hover:text-white"
            }`}
            onClick={() => setActiveTab("keys")}
          >
            <KeyRound size={16} /> API keys
          </button>
          <button
            type="button"
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === "explorer"
                ? "developer-nav-active"
                : "text-slate-300 hover:bg-white/5 hover:text-white"
            }`}
            onClick={() => setActiveTab("explorer")}
          >
            <Terminal size={16} /> API Explorer
          </button>
          <button
            type="button"
            className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === "webhooks-lab"
                ? "developer-nav-active"
                : "text-slate-300 hover:bg-white/5 hover:text-white"
            }`}
            onClick={() => setActiveTab("webhooks-lab")}
          >
            <Code2 size={16} /> Signature Lab
          </button>
          <Link to="/invoices">
            <ReceiptText size={16} /> Invoices
          </Link>
          {canReadWebhooks && (
            <Link to="/webhooks">
              <Webhook size={16} /> Webhooks
            </Link>
          )}
          <a href="/v1/openapi.json" target="_blank" rel="noreferrer">
            <BookOpen size={16} /> OpenAPI JSON
          </a>
          <Link to="/checkout/demo">
            <Braces size={16} /> Checkout preview
          </Link>
        </nav>
        <Link className="developer-business-link" to="/">
          <ArrowLeft size={15} /> Back to SmartPay Business
        </Link>
      </aside>

      <main className="developer-main">
        <header className="developer-topbar">
          <div>
            <span>Developer workspace</span>
            <strong>{environmentLabel}</strong>
          </div>
          <span className="developer-session">{session.user.email}</span>
        </header>

        <div className="developer-content">
          {activeTab === "overview" && (
            <>
              <div className="developer-heading">
                <div>
                  <span>SMARTPAY API V1</span>
                  <h1>Developer platform</h1>
                  <p>
                    Complete REST API for payments, refunds, transfers, customers, payment links,
                    hosted checkout, invoices, signed webhooks, and ledger inspection.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="developer-api-button"
                    onClick={() => setActiveTab("keys")}
                  >
                    <KeyRound size={15} /> Create API key
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-emerald-500/60"
                    onClick={() => setActiveTab("explorer")}
                  >
                    <Terminal size={14} /> API Explorer
                  </button>
                  <a
                    href="/v1/openapi.json"
                    download="smartpay-openapi-v1.json"
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-emerald-500/60"
                  >
                    <Download size={14} /> OpenAPI 3.0
                  </a>
                </div>
              </div>

              <section className="developer-metrics">
                <article>
                  <span>Base URL</span>
                  <strong className="font-mono text-sm break-all">{origin}/v1</strong>
                  <small>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                      onClick={() => void copyText("base-url", `${origin}/v1`)}
                    >
                      {copiedKey === "base-url" ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === "base-url" ? "Copied" : "Copy base URL"}
                    </button>
                  </small>
                </article>
                <article>
                  <span>Live endpoints</span>
                  <strong>{openApiQuery.isPending ? "…" : endpoints.length}</strong>
                  <small>{groupedEndpoints.length} resource groups</small>
                </article>
                <article>
                  <span>API keys</span>
                  <strong>{canReadKeys ? "Available" : "Restricted"}</strong>
                  <small>Bearer or X-API-Key</small>
                </article>
                <article>
                  <span>Service status</span>
                  <strong>
                    {readinessQuery.isPending
                      ? "Checking"
                      : readinessQuery.isError
                        ? "Unavailable"
                        : readinessQuery.data?.status === "ready"
                          ? "Ready"
                          : "Not ready"}
                  </strong>
                  <small>
                    {readinessQuery.data
                      ? Object.entries(readinessQuery.data.checks)
                          .map(([name, status]) => `${name}: ${status}`)
                          .join(" · ") || "All checks ok"
                      : "API dependency readiness"}
                  </small>
                </article>
              </section>

              <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">Quickstart — First API call</h2>
                    <p className="text-xs text-slate-400">
                      Create a scoped secret key right inside{" "}
                      <button
                        type="button"
                        className="font-semibold text-emerald-300 hover:underline"
                        onClick={() => setActiveTab("keys")}
                      >
                        API Keys Studio
                      </button>{" "}
                      and pass it via <code className="font-mono text-emerald-300">Authorization: Bearer</code>{" "}
                      or <code className="font-mono text-emerald-300">X-API-Key</code>.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-emerald-500/60"
                    onClick={() =>
                      void copyText(
                        "quickstart",
                        `curl -X POST "${origin}/v1/payments" \\\n  -H "Authorization: Bearer era_test_YOUR_API_KEY" \\\n  -H "Idempotency-Key: order_1042" \\\n  -H "Content-Type: application/json" \\\n  -d '{"amountMinor":25000,"currency":"USD","paymentMethod":"card","description":"Order #1042"}'`
                      )
                    }
                  >
                    {copiedKey === "quickstart" ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === "quickstart" ? "Copied" : "Copy cURL"}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-black/50 p-4 font-mono text-xs leading-relaxed text-emerald-200">
{`curl -X POST "${origin}/v1/payments" \\
  -H "Authorization: Bearer era_test_YOUR_API_KEY" \\
  -H "Idempotency-Key: order_1042" \\
  -H "Content-Type: application/json" \\
  -d '{"amountMinor":25000,"currency":"USD","paymentMethod":"card","description":"Order #1042"}'`}
                </pre>
              </div>

              <section className="developer-panels mt-6">
                <article>
                  <div className="developer-panel-icon">
                    <KeyRound size={18} />
                  </div>
                  <div>
                    <h2>API Keys Studio</h2>
                    <p>Create keys from scratch, copy snippets for external systems, rotate, and revoke.</p>
                  </div>
                  <button
                    type="button"
                    className="text-left text-xs font-semibold text-emerald-400 hover:underline"
                    onClick={() => setActiveTab("keys")}
                  >
                    Create or manage keys →
                  </button>
                </article>
                <article>
                  <div className="developer-panel-icon">
                    <Terminal size={18} />
                  </div>
                  <div>
                    <h2>Interactive API Explorer</h2>
                    <p>Browse all {endpoints.length} endpoints and run live requests against Cloud SQL.</p>
                  </div>
                  <button
                    type="button"
                    className="text-left text-xs font-semibold text-emerald-400 hover:underline"
                    onClick={() => setActiveTab("explorer")}
                  >
                    Open explorer →
                  </button>
                </article>
                <article>
                  <div className="developer-panel-icon">
                    <ReceiptText size={18} />
                  </div>
                  <div>
                    <h2>Invoice Payment API</h2>
                    <p>Automate itemized invoices, checkout links, aging metrics, mark-paid, and voids.</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      className="text-left text-xs font-semibold text-emerald-400 hover:underline"
                      onClick={() => {
                        setSearch("invoice");
                        setActiveTab("explorer");
                      }}
                    >
                      Try /v1/invoices →
                    </button>
                    <Link className="text-xs font-medium text-slate-300 hover:text-white" to="/invoices">
                      Open UI
                    </Link>
                  </div>
                </article>
                {canReadWebhooks && (
                  <article>
                    <div className="developer-panel-icon">
                      <Webhook size={18} />
                    </div>
                    <div>
                      <h2>Webhook delivery &amp; testing</h2>
                      <p>Register public HTTPS endpoints, send test events, and inspect deliveries.</p>
                    </div>
                    <Link to="/webhooks">Open webhooks</Link>
                  </article>
                )}
                <article>
                  <div className="developer-panel-icon">
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h2>Security &amp; idempotency</h2>
                    <p>Enforces scopes, IP allowlists, HMAC-SHA256 webhook signing, and tamper-evident audits.</p>
                  </div>
                  <button
                    type="button"
                    className="text-left text-xs font-semibold text-emerald-400 hover:underline"
                    onClick={() => setActiveTab("webhooks-lab")}
                  >
                    Test signatures →
                  </button>
                </article>
              </section>
            </>
          )}

          {activeTab === "keys" && (
            <ApiKeyStudio
              baseUrl={origin}
              onLoadKeyIntoExplorer={(rawKey, endpointId) => {
                setCustomApiKey(rawKey);
                if (endpointId) setSelectedId(endpointId);
                setActiveTab("explorer");
              }}
            />
          )}

          {activeTab === "explorer" && (
            <div className="space-y-4">
              <div className="developer-heading">
                <div>
                  <span>LIVE PLAYGROUND</span>
                  <h1>API v1 Explorer</h1>
                  <p>
                    Execute real requests using your signed-in workspace session, or paste an API key
                    in memory to test scoped access.
                  </p>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5">
                  <Lock size={13} className="text-slate-400" />
                  <input
                    type="password"
                    value={customApiKey}
                    onChange={(e) => setCustomApiKey(e.target.value)}
                    placeholder="Optional era_test_… (memory only)"
                    className="w-56 bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Endpoint Sidebar */}
                <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-slate-950/70 p-3 max-h-[680px] overflow-y-auto">
                  <div className="relative mb-3">
                    <Search size={14} className="absolute left-3 top-2.5 text-slate-500" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter endpoints…"
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
                    />
                  </div>

                  {openApiQuery.isPending && (
                    <p className="p-3 text-xs text-slate-400">Loading OpenAPI schema…</p>
                  )}
                  {openApiQuery.isError && (
                    <p className="p-3 text-xs text-rose-400">Could not load /v1/openapi.json.</p>
                  )}

                  <div className="space-y-4">
                    {groupedEndpoints.map(([group, eps]) => (
                      <div key={group}>
                        <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {group}
                        </p>
                        <div className="space-y-1">
                          {eps.map((ep) => {
                            const active = selectedEndpoint?.id === ep.id;
                            return (
                              <button
                                key={ep.id}
                                type="button"
                                onClick={() => setSelectedId(ep.id)}
                                className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                                  active
                                    ? "border-emerald-500/50 bg-emerald-500/10"
                                    : "border-transparent hover:bg-white/5"
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`inline-block w-14 shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-[10px] font-bold ${
                                      METHOD_BADGE[ep.method] ?? ""
                                    }`}
                                  >
                                    {ep.method}
                                  </span>
                                  <span className="truncate font-mono text-[11px] text-slate-200">
                                    {ep.path}
                                  </span>
                                </div>
                                <p className="mt-1 truncate text-[11px] text-slate-400">
                                  {ep.summary}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Request / Response Workbench */}
                <div className="lg:col-span-8 space-y-4">
                  {selectedEndpoint && (
                    <>
                      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded border px-2 py-0.5 font-mono text-xs font-bold ${
                                  METHOD_BADGE[selectedEndpoint.method] ?? ""
                                }`}
                              >
                                {selectedEndpoint.method}
                              </span>
                              <code className="font-mono text-sm font-semibold text-white">
                                {selectedEndpoint.path}
                              </code>
                              {selectedEndpoint.isPublic && (
                                <span className="text-[11px] font-medium text-emerald-400">
                                  Public
                                </span>
                              )}
                            </div>
                            <h2 className="mt-2 text-base font-semibold text-white">
                              {selectedEndpoint.summary}
                            </h2>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {selectedEndpoint.description}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={requestPending}
                            onClick={() => void handleSendRequest()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                          >
                            {requestPending ? (
                              <RefreshCw size={14} className="animate-spin" />
                            ) : (
                              <Play size={14} />
                            )}
                            {requestPending ? "Sending…" : "Send request"}
                          </button>
                        </div>

                        {selectedEndpoint.pathParams.length > 0 && (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {selectedEndpoint.pathParams.map((param) => (
                              <label key={param} className="block">
                                <span className="mb-1 block font-mono text-[11px] text-slate-400">
                                  Path param: {`{${param}}`}
                                </span>
                                <input
                                  type="text"
                                  value={pathValues[param] ?? ""}
                                  onChange={(e) =>
                                    setPathValues((prev) => ({ ...prev, [param]: e.target.value }))
                                  }
                                  placeholder={`Enter ${param}`}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                                />
                              </label>
                            ))}
                          </div>
                        )}

                        {Object.keys(selectedEndpoint.queryDefaults).length > 0 && (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {Object.keys(selectedEndpoint.queryDefaults).map((key) => (
                              <label key={key} className="block">
                                <span className="mb-1 block font-mono text-[11px] text-slate-400">
                                  Query: {key}
                                </span>
                                <input
                                  type="text"
                                  value={queryValues[key] ?? ""}
                                  onChange={(e) =>
                                    setQueryValues((prev) => ({ ...prev, [key]: e.target.value }))
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                                />
                              </label>
                            ))}
                          </div>
                        )}

                        {selectedEndpoint.supportsIdempotency && (
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="flex-1 min-w-[200px]">
                              <span className="mb-1 block font-mono text-[11px] text-slate-400">
                                Idempotency-Key header
                              </span>
                              <input
                                type="text"
                                value={idempotencyKey}
                                onChange={(e) => setIdempotencyKey(e.target.value)}
                                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setIdempotencyKey(
                                  `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
                                )
                              }
                              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/60"
                            >
                              New key
                            </button>
                          </div>
                        )}

                        {(selectedEndpoint.method === "POST" ||
                          selectedEndpoint.method === "PATCH") && (
                          <label className="block">
                            <span className="mb-1 block font-mono text-[11px] text-slate-400">
                              JSON request body
                            </span>
                            <textarea
                              rows={8}
                              value={bodyText}
                              onChange={(e) => setBodyText(e.target.value)}
                              className="w-full rounded-lg border border-slate-700 bg-black/50 p-3 font-mono text-xs leading-relaxed text-emerald-100 focus:border-emerald-500/60 focus:outline-none"
                              spellCheck={false}
                            />
                          </label>
                        )}
                      </div>

                      {responseState && (
                        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-3 text-xs">
                              <span
                                className={`font-mono font-bold ${
                                  responseState.status >= 200 && responseState.status < 300
                                    ? "text-emerald-400"
                                    : "text-rose-400"
                                }`}
                              >
                                HTTP {responseState.status || "ERR"}
                              </span>
                              <span className="text-slate-400">{responseState.durationMs} ms</span>
                              {responseState.correlationId && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  {responseState.correlationId}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void copyText("response", responseState.body)}
                              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-emerald-500/60"
                            >
                              {copiedKey === "response" ? <Check size={12} /> : <Copy size={12} />}
                              {copiedKey === "response" ? "Copied" : "Copy JSON"}
                            </button>
                          </div>
                          <pre className="max-h-80 overflow-auto rounded-lg bg-black/60 p-3 font-mono text-xs leading-relaxed text-slate-100">
                            {responseState.body}
                          </pre>
                        </div>
                      )}

                      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
                            {(["curl", "node", "python"] as SnippetLang[]).map((lang) => (
                              <button
                                key={lang}
                                type="button"
                                onClick={() => setSnippetLang(lang)}
                                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                                  snippetLang === lang
                                    ? "bg-emerald-600 text-white"
                                    : "text-slate-400 hover:text-white"
                                }`}
                              >
                                {lang === "curl" ? "cURL" : lang === "node" ? "TypeScript" : "Python"}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyText("snippet", codeSnippet)}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:border-emerald-500/60"
                          >
                            {copiedKey === "snippet" ? <Check size={12} /> : <Copy size={12} />}
                            {copiedKey === "snippet" ? "Copied" : "Copy code"}
                          </button>
                        </div>
                        <pre className="overflow-x-auto rounded-lg bg-black/60 p-3 font-mono text-xs leading-relaxed text-cyan-100">
                          {codeSnippet}
                        </pre>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "webhooks-lab" && (
            <div className="space-y-5">
              <div className="developer-heading">
                <div>
                  <span>CRYPTOGRAPHIC VERIFICATION</span>
                  <h1>Webhook Signature Lab</h1>
                  <p>
                    Verify <code className="font-mono text-emerald-300">X-SmartPay-Signature</code>{" "}
                    headers (<code className="font-mono">t=&lt;unix&gt;,v1=&lt;hmac_sha256&gt;</code>)
                    using constant-time comparison and timestamp tolerance checks.
                  </p>
                </div>
                {canReadWebhooks && (
                  <Link className="developer-api-button" to="/webhooks">
                    <Webhook size={15} /> Manage endpoints
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-300">
                      Raw JSON payload
                    </span>
                    <textarea
                      rows={5}
                      value={whPayload}
                      onChange={(e) => setWhPayload(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-black/50 p-3 font-mono text-xs text-slate-100 focus:border-emerald-500/60 focus:outline-none"
                      spellCheck={false}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-300">
                      X-SmartPay-Signature header
                    </span>
                    <input
                      type="text"
                      value={whHeader}
                      onChange={(e) => setWhHeader(e.target.value)}
                      placeholder="t=1735400000,v1=..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-300">
                      Signing secret (used only for this check)
                    </span>
                    <input
                      type="password"
                      value={whSecret}
                      onChange={(e) => setWhSecret(e.target.value)}
                      placeholder="whsec_…"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
                      autoComplete="off"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={whLoading || !whPayload.trim() || !whHeader.trim() || !whSecret.trim()}
                    onClick={() => void handleVerifySignature()}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    <ShieldCheck size={14} />
                    {whLoading ? "Verifying…" : "Verify signature"}
                  </button>

                  {whResult && (
                    <pre className="rounded-lg bg-black/60 p-3 font-mono text-xs text-emerald-200">
                      {whResult}
                    </pre>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-white">Node.js verification example</h2>
                  <pre className="overflow-x-auto rounded-lg bg-black/60 p-4 font-mono text-xs leading-relaxed text-cyan-100">
{`import crypto from "node:crypto";

export function verifySmartPayWebhook(rawBody, header, secret, toleranceSec = 300) {
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=")));
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || !parts.v1) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSec) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(\`\${timestamp}.\${rawBody}\`, "utf8")
    .digest("hex");

  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(parts.v1, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}`}
                  </pre>
                </div>
              </div>
            </div>
          )}

          <div className="developer-note mt-6">
            <RotateCcw size={14} /> All /v1 mutations write to the tamper-evident audit chain and
            honor merchant scopes, idempotency keys, and IP allowlists.
          </div>
        </div>
      </main>
    </div>
  );
}
