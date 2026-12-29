import { resolve } from "node:path";
import { runner } from "node-pg-migrate";
import type { DatabaseConfig } from "../config.js";

export async function migrate(
  database: DatabaseConfig,
  log: (message: string) => void,
): Promise<void> {
  await runner({
    databaseUrl: database,
    dir: resolve(import.meta.dirname, "../../../migrations"),
    direction: "up",
    migrationsTable: "schema_migrations",
    log,
  });
}
