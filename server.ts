import "dotenv/config";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import express from "express";
import { eraApiRouter } from "./src/routes/era-api.ts";

const PORT = Number(process.env["PORT"] ?? 3000);
const isProduction = process.env["NODE_ENV"] === "production";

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

async function startServer() {
  process.env["ERA_UNIFIED_SERVER"] = "1";
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  // Mount live ERA API routes backed by Cloud SQL PostgreSQL + Firebase Auth
  app.use(eraApiRouter);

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
