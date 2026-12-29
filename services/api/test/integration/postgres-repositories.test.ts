import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EmailAlreadyRegisteredError } from "../../src/application/errors.js";
import type { TaskEvent } from "../../src/application/task-event.js";
import { ChangeTaskStatus } from "../../src/application/tasks/change-task-status.js";
import { CreateTask } from "../../src/application/tasks/create-task.js";
import { DeleteTask } from "../../src/application/tasks/delete-task.js";
import { PostgresTaskRepository } from "../../src/infrastructure/persistence/postgres-task-repository.js";
import { PostgresUserRepository } from "../../src/infrastructure/persistence/postgres-user-repository.js";
import { contractViolations } from "../support/contract.js";
import { ManualClock } from "../support/fakes.js";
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

describe("republishAll", () => {
  it("queues the current state of every task, with events that meet the contract", async () => {
    await emptyTables(pool);
    const repository = new PostgresTaskRepository(pool);
    const context = { userId: await addUser(pool, "ana@example.com"), correlationId: "req-1" };
    const clock = new ManualClock();
    const create = (title: string) => new CreateTask(repository, clock).execute({ title }, context);
    const pending = await create("pending");
    const started = await create("started");
    const completed = await create("completed");
    const deleted = await create("deleted");
    const change = new ChangeTaskStatus(repository, clock);
    await change.execute({ id: started.id, status: "in_progress" }, context);
    await change.execute({ id: completed.id, status: "completed" }, context);
    await new DeleteTask(repository, clock).execute(deleted.id, context);
    await pool.query("TRUNCATE outbox");

    expect(await repository.republishAll("republish-1")).toBe(3);

    const { rows } = await pool.query<{ payload: TaskEvent }>("SELECT payload FROM outbox");
    const events = rows.map((row) => row.payload);
    expect(events.flatMap(contractViolations)).toEqual([]);
    expect(
      new Map(events.map(({ type, task }) => [task.id, [type, task.version] as const])),
    ).toEqual(
      new Map([
        [pending.id, ["task.created", 1]],
        [started.id, ["task.status_changed", 2]],
        [completed.id, ["task.completed", 2]],
      ]),
    );
  });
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
