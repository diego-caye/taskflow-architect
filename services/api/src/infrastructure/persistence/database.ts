import pg from "pg";
import type { DatabaseConfig } from "../config.js";
import type { Logger } from "../logger.js";

export const UNIQUE_VIOLATION = "23505";

export function createPool(config: DatabaseConfig, logger: Logger): pg.Pool {
  const pool = new pg.Pool({
    ...config,
    max: 10,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10_000,
  });
  // An idle connection dropped by the server emits here. Without a listener it kills the process.
  pool.on("error", (error) => logger.warn({ err: error }, "idle database connection lost"));
  return pool;
}

export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let connectionError: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((rollbackError: Error) => {
      connectionError = rollbackError;
    });
    throw error;
  } finally {
    // Passing an error discards the connection instead of returning a broken one to the pool.
    client.release(connectionError);
  }
}
