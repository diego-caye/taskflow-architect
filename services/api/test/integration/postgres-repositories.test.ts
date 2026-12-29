import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EmailAlreadyRegisteredError } from "../../src/application/errors.js";
import type { TaskEvent } from "../../src/application/task-event.js";
import { PostgresTaskRepository } from "../../src/infrastructure/persistence/postgres-task-repository.js";
import { PostgresUserRepository } from "../../src/infrastructure/persistence/postgres-user-repository.js";
import { addUser, connectToTestDatabase, emptyTables } from "../support/postgres.js";
import { describeTaskRepository } from "../support/task-repository-contract.js";

let pool: pg.Pool;
beforeAll(async () => {
  pool = await connectToTestDatabase();
});
afterAll(() => pool.end());

describeTaskRepository("PostgresTaskRepository", async () => {
  await emptyTables(pool);
  return {
    repository: new PostgresTaskRepository(pool),
    ownerId: await addUser(pool, "owner@example.com"),
    strangerId: await addUser(pool, "stranger@example.com"),
    storedEvents: async () => {
      const { rows } = await pool.query<{ payload: TaskEvent }>(
        "SELECT payload FROM outbox ORDER BY id",
      );
      return rows.map((row) => row.payload);
    },
  };
});

describe("PostgresUserRepository", () => {
  it("lets only one of two simultaneous sign-ups keep the email", async () => {
    await emptyTables(pool);
    const results = await Promise.allSettled([
      addUser(pool, "ana@example.com"),
      addUser(pool, "ana@example.com"),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
      EmailAlreadyRegisteredError,
    );
    expect(await new PostgresUserRepository(pool).findByEmail("ana@example.com")).not.toBeNull();
  });
});
