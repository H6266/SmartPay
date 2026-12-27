import { Pool } from "pg";

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error("Database pool settings must be positive integers");
  }
  return parsed;
}

export function createDatabasePool(connectionString = process.env.DATABASE_URL): Pool {
  if (!connectionString) {
    console.warn("[AI Studio] DATABASE_URL not configured — using mock PostgreSQL pool");
    const mockClient = {
      query: async () => ({ rows: [], rowCount: 0, command: "", oid: 0, fields: [] }),
      release: () => {},
    };
    return {
      query: async () => ({ rows: [], rowCount: 0, command: "", oid: 0, fields: [] }),
      connect: async () => mockClient,
      end: async () => {},
      on: () => {},
    } as unknown as Pool;
  }

  const pool = new Pool({
    connectionString,
    max: positiveInteger(process.env.ERA_DB_POOL_MAX, 5),
    idleTimeoutMillis: positiveInteger(process.env.ERA_DB_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: positiveInteger(process.env.ERA_DB_CONNECTION_TIMEOUT_MS, 3_000),
  });
  pool.on("error", (error: NodeJS.ErrnoException) => {
    console.error("Unexpected idle PostgreSQL client error", {
      code: error.code ?? "UNKNOWN",
    });
  });
  return pool;
}
