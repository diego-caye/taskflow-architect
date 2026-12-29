import type pg from "pg";
import { pino } from "pino";
import { createPool } from "../../src/infrastructure/persistence/database.js";
import { migrate } from "../../src/infrastructure/persistence/migrations.js";
import { PostgresUserRepository } from "../../src/infrastructure/persistence/postgres-user-repository.js";

export const silentLogger = pino({ level: "silent" });

/** The disposable database of docker-compose.test.yml, which accepts connections without password. */
const database = {
  host: process.env["DB_HOST"] ?? "localhost",
  port: 5432,
  database: "postgres",
  user: "postgres",
  password: "",
  ssl: false,
};

export async function connectToTestDatabase(): Promise<pg.Pool> {
  await migrate(database, () => undefined);
  return createPool(database, silentLogger);
}

export async function emptyTables(pool: pg.Pool): Promise<void> {
  await pool.query("TRUNCATE users, tasks, outbox");
}

export async function addUser(pool: pg.Pool, email: string): Promise<string> {
  const id = crypto.randomUUID();
  await new PostgresUserRepository(pool).add({
    id,
    email,
    passwordHash: "hash",
    createdAt: new Date(),
  });
  return id;
}
