import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig } from "vitest/config";
import { loadEnv, type Plugin, type ProxyOptions } from "vite";

const API_ONLY_PREFIXES = ["/api", "/v1", "/auth", "/admin/auth", "/admin/api"];
const SPA_OR_API_PREFIXES = [
  "/merchant",
  "/payments",
  "/refunds",
  "/api-keys",
  "/webhooks",
  "/refund-policies",
  "/settlements",
  "/transfers",
  "/chargebacks",
  "/reconciliation",
  "/health"
];

function writeOfflineResponse(req: IncomingMessage, res: ServerResponse): void {
  const url = (req.url || "").split("?")[0];
  if (url === "/auth/session") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized", message: "Backend API not connected" }));
    return;
  }
  if (url === "/auth/oidc/status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        configured: false,
        sessionConfigured: false,
        providers: { google: false, apple: false, microsoft: false, custom: false },
        missingConfiguration: {
          session: ["DATABASE_URL", "ERA_SESSION_SECRET", "ERA_PORTAL_ORIGIN"],
          providers: { google: [], apple: [], microsoft: [], custom: [] }
        },
        invalidConfiguration: []
      })
    );
    return;
  }
  if (url === "/admin/auth/status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        configured: false,
        missingConfiguration: [
          "ERA_ADMIN_OIDC_ISSUER",
          "ERA_ADMIN_OIDC_CLIENT_ID",
          "ERA_ADMIN_OIDC_CLIENT_SECRET",
          "ERA_ADMIN_OIDC_REDIRECT_URI",
          "ERA_ADMIN_ALLOWED_EMAILS"
        ],
        invalidConfiguration: [],
        mfaRequired: true
      })
    );
    return;
  }
  if (url === "/admin/auth/session") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized", message: "Administrator sign-in is not configured." }));
    return;
  }
  res.writeHead(503, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      error: "backend_unavailable",
      message: "SmartPay backend API is not running in this environment. Use /demo or /admin-demo to preview."
    })
  );
}

function offlineApiPlugin(): Plugin {
  return {
    name: "era-offline-api-fallback",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || "").split("?")[0];
        const matchesApiOnly = API_ONLY_PREFIXES.some(
          (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
        );
        const matchesSpaOrApi = SPA_OR_API_PREFIXES.some(
          (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
        );
        if (!matchesApiOnly && !matchesSpaOrApi) {
          next();
          return;
        }
        if (matchesSpaOrApi && req.headers.accept?.includes("text/html")) {
          next();
          return;
        }
        writeOfflineResponse(req, res);
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "../..", "");
  const isUnifiedServer = process.env.ERA_UNIFIED_SERVER === "1";
  const proxyTarget = isUnifiedServer ? "" : env.VITE_API_PROXY_TARGET?.trim();

  const apiProxy = (preserveSpaRoutes = true): ProxyOptions => ({
    target: proxyTarget,
    configure: (proxy) => {
      proxy.on("error", (_err, req, res) => {
        const serverRes = res as ServerResponse | undefined;
        if (!serverRes || typeof serverRes.writeHead !== "function" || serverRes.headersSent) {
          return;
        }
        writeOfflineResponse(req, serverRes);
      });
    },
    ...(preserveSpaRoutes
      ? {
          bypass: (request: IncomingMessage) =>
            request.headers.accept?.includes("text/html") ? request.url : undefined
        }
      : {})
  });

  const proxy =
    !isUnifiedServer && proxyTarget
      ? {
          ...Object.fromEntries(API_ONLY_PREFIXES.map((prefix) => [prefix, apiProxy(false)])),
          ...Object.fromEntries(SPA_OR_API_PREFIXES.map((prefix) => [prefix, apiProxy(true)]))
        }
      : undefined;

  const useOfflineFallback = !isUnifiedServer && !proxyTarget;

  return {
    envDir: "../..",
    plugins: [react(), tailwindcss(), ...(useOfflineFallback ? [offlineApiPlugin()] : [])],
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
      proxy
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "vendor-react", test: /node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/ },
              { name: "vendor-firebase", test: /node_modules[\\/](firebase|@firebase)[\\/]/ },
              { name: "vendor-query", test: /node_modules[\\/]@tanstack[\\/]/ },
              { name: "vendor-icons", test: /node_modules[\\/]lucide-react[\\/]/ }
            ]
          }
        }
      }
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test-setup.ts"]
    }
  };
});
