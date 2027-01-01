import "dotenv/config";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { eraApiRouter } from "./src/routes/era-api.ts";

const PORT = Number(process.env["PORT"] ?? 3000);
const isProduction = process.env["NODE_ENV"] === "production";

const API_ONLY_PREFIXES = ["/api", "/v1", "/admin/api", "/admin/auth"];
const DUAL_SPA_API_PREFIXES = [
  "/auth",
  "/api-keys",
  "/merchant",
  "/payments",
  "/refunds",
  "/refund-policies",
  "/settlements",
  "/transfers",
  "/chargebacks",
  "/reconciliation",
  "/webhooks",
];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const MAX_KEYS = 10_000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (hits.size > MAX_KEYS) {
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
      if (hits.size > MAX_KEYS) hits.clear();
    }

    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const current = hits.get(clientIp);
    if (!current || current.resetAt <= now) {
      hits.set(clientIp, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    current.count += 1;
    if (current.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: "rate_limit_exceeded",
        message: "Too many requests. Please wait a moment and try again.",
      });
      return;
    }
    next();
  };
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  next();
}

function apiNotFoundHandler(req: Request, res: Response, next: NextFunction): void {
  const pathname = req.path;
  if (matchesPrefix(pathname, API_ONLY_PREFIXES)) {
    res.status(404).json({
      error: "not_found",
      message: `API endpoint "${req.method} ${pathname}" does not exist.`,
    });
    return;
  }
  if (
    matchesPrefix(pathname, DUAL_SPA_API_PREFIXES) &&
    !(req.method === "GET" && req.headers.accept?.includes("text/html"))
  ) {
    res.status(404).json({
      error: "not_found",
      message: `API endpoint "${req.method} ${pathname}" does not exist.`,
    });
    return;
  }
  next();
}

async function loadPortalVite(portalRoot: string) {
  const reqFromPortal = createRequire(path.join(portalRoot, "package.json"));
  const viteEntry = reqFromPortal.resolve("vite");
  const viteMod = (await import(pathToFileURL(viteEntry).href)) as {
    createServer: (config: Record<string, unknown>) => Promise<{
      middlewares: express.RequestHandler;
    }>;
  };
  return viteMod.createServer;
}

function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = typeof req.headers["x-correlation-id"] === "string" ? req.headers["x-correlation-id"].trim() : "";
  const id = incoming && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming)
    ? incoming
    : `cor_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  (req as Request & { correlationId?: string }).correlationId = id;
  res.setHeader("X-Correlation-Id", id);
  next();
}

async function startServer() {
  process.env["ERA_UNIFIED_SERVER"] = "1";
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeaders);
  app.use(correlationMiddleware);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  // Bounded rate limits before API handlers (stricter on public, security, identity, payouts, and exports)
  const publicLimiter = createRateLimiter(60, 60_000);
  const sensitiveLimiter = createRateLimiter(30, 60_000);
  const apiLimiter = createRateLimiter(240, 60_000);
  app.use("/api/public", publicLimiter);
  app.use(
    [
      "/api/security/mfa",
      "/api/security/step-up",
      "/api/identity/documents",
      "/api/wallets/transfers/payout",
      "/api/wallets/transfers/bulk",
      "/api/trace/export",
      "/api/trace/verify-chain",
      "/api/operations/reconcile/run",
      "/api/operations/audit-anchor",
      "/api/compliance/screen",
    ],
    sensitiveLimiter
  );
  app.use(["/api", "/v1", "/auth", "/payments", "/transfers", "/chargebacks", "/webhooks", "/api-keys"], apiLimiter);

  // Mount live ERA API routes, allowing browser HTML navigations on shared SPA paths to load the React app
  app.use((req, res, next) => {
    if (
      req.method === "GET" &&
      req.headers.accept?.includes("text/html") &&
      matchesPrefix(req.path, DUAL_SPA_API_PREFIXES) &&
      req.path !== "/auth/oidc/status" &&
      req.path !== "/auth/providers" &&
      req.path !== "/auth/session" &&
      req.path !== "/auth/identities" &&
      req.path !== "/auth/activity"
    ) {
      next();
      return;
    }
    eraApiRouter(req, res, next);
  });

  // Return JSON 404 for unmatched API requests instead of falling through to SPA index.html
  app.use(apiNotFoundHandler);

  const portalRoot = path.resolve(process.cwd(), "apps/merchant-portal");

  if (!isProduction) {
    const createViteServer = await loadPortalVite(portalRoot);
    const vite = await createViteServer({
      root: portalRoot,
      configFile: path.join(portalRoot, "vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        proxy: undefined,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(portalRoot, "dist");
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ERA unified server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer().catch((err) => {
  console.error("Failed to start ERA server:", err);
  process.exit(1);
});
