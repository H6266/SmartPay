import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

declare global {
  var _postgresPool: Pool | undefined;
}

export const isDatabaseConfigured = Boolean(
  process.env["SQL_HOST"]?.trim() || process.env["DATABASE_URL"]?.trim()
);

const DB_OFFLINE_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "57P03",
]);

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (!isDatabaseConfigured) return true;
  if (!err || typeof err !== "object") return false;
  const candidate = err as { code?: unknown; cause?: unknown; message?: unknown };
  if (typeof candidate.code === "string" && DB_OFFLINE_CODES.has(candidate.code)) {
    return true;
  }
  if (
    typeof candidate.message === "string" &&
    /ECONNREFUSED|connect\s+ETIMEDOUT|connection terminated|database .* does not exist/i.test(
      candidate.message
    )
  ) {
    return true;
  }
  if (candidate.cause && candidate.cause !== err) {
    return isDatabaseUnavailableError(candidate.cause);
  }
  return false;
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    const connectionString = process.env["DATABASE_URL"]?.trim();
    global._postgresPool = new Pool(
      connectionString && !process.env["SQL_HOST"]?.trim()
        ? {
            connectionString,
            max: 10,
            connectionTimeoutMillis: 5000,
          }
        : {
            host: process.env["SQL_HOST"],
            user: process.env["SQL_USER"],
            password: process.env["SQL_PASSWORD"],
            database: process.env["SQL_DB_NAME"],
            max: 10,
            connectionTimeoutMillis: isDatabaseConfigured ? 15000 : 1500,
          }
    );

    global._postgresPool.on("error", (err) => {
      console.error("Unexpected error on idle SQL pool client:", err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
export { pool };
