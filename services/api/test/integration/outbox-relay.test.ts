import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CreateTask } from "../../src/application/tasks/create-task.js";
import type { TaskEvent } from "../../src/application/task-event.js";
import {
  OutboxRelay,
  type EventPublisher,
} from "../../src/infrastructure/messaging/outbox-relay.js";
import { PostgresTaskRepository } from "../../src/infrastructure/persistence/postgres-task-repository.js";
import { ManualClock } from "../support/fakes.js";
import { addUser, connectToTestDatabase, emptyTables, silentLogger } from "../support/postgres.js";

class RecordingPublisher implements EventPublisher {
  readonly published: TaskEvent[] = [];
  attempts = 0;
  available = true;
  /** Lets a test keep a batch in flight. */
  gate: Promise<void> = Promise.resolve();

  connect(): Promise<void> {
    return Promise.resolve();
  }

  async publish(events: readonly TaskEvent[]): Promise<void> {
    this.attempts += 1;
    await this.gate;
    if (!this.available) throw new Error("broker down");
    this.published.push(...events);
  }
}

let pool: pg.Pool;
let createTask: (title: string) => Promise<unknown>;

beforeAll(async () => {
  pool = await connectToTestDatabase();
});
afterAll(() => pool.end());

beforeEach(async () => {
  await emptyTables(pool);
  const userId = await addUser(pool, "ana@example.com");
  const useCase = new CreateTask(new PostgresTaskRepository(pool), new ManualClock());
  createTask = (title) => useCase.execute({ title }, { userId, correlationId: "req-1" });
});

describe("OutboxRelay", () => {
  it("publishes each pending event once, in order", async () => {
    const publisher = new RecordingPublisher();
    const relay = new OutboxRelay(pool, publisher, silentLogger);
    await createTask("one");
    await createTask("two");

    expect(await relay.publishPending()).toBe(2);
    expect(await relay.publishPending()).toBe(0);
    expect(publisher.published.map((event) => event.type)).toEqual([
      "task.created",
      "task.created",
    ]);
  });

  it("keeps the events when the broker fails and delivers them when it recovers", async () => {
    const publisher = new RecordingPublisher();
    const relay = new OutboxRelay(pool, publisher, silentLogger);
    await createTask("survives the outage");

    publisher.available = false;
    await expect(relay.publishPending()).rejects.toThrow("broker down");
    publisher.available = true;

    expect(await relay.publishPending()).toBe(1);
  });

  it("does not publish the same event from two replicas at the same time", async () => {
    await createTask("contended");
    const slow = new RecordingPublisher();
    const fast = new RecordingPublisher();
    const { promise, resolve } = Promise.withResolvers<void>();
    slow.gate = promise;

    const slowBatch = new OutboxRelay(pool, slow, silentLogger).publishPending();
    await expect
      .poll(async () => {
        const { rowCount } = await pool.query("SELECT 1 FROM outbox FOR UPDATE SKIP LOCKED");
        return rowCount;
      })
      .toBe(0);

    // It returns immediately instead of waiting for the row locked by the other replica.
    expect(await new OutboxRelay(pool, fast, silentLogger).publishPending()).toBe(0);
    resolve();
    expect(await slowBatch).toBe(1);
  });

  it("works in the background: recovers from an outage, purges old events and stops", async () => {
    await pool.query(
      `INSERT INTO outbox (payload, published_at)
       VALUES ('{}', now() - interval '8 days'), ('{}', now() - interval '6 days')`,
    );
    const publisher = new RecordingPublisher();
    publisher.available = false;
    const relay = new OutboxRelay(pool, publisher, silentLogger);
    await createTask("during the outage");

    relay.start();
    await expect.poll(() => publisher.attempts).toBeGreaterThan(0);
    expect(publisher.published).toHaveLength(0);
    publisher.available = true;
    await expect.poll(() => publisher.published, { timeout: 5000 }).toHaveLength(1);

    // Of the two old events, only the one past the retention is gone.
    await expect
      .poll(async () => (await pool.query("SELECT 1 FROM outbox")).rowCount, { timeout: 5000 })
      .toBe(2);

    await relay.stop();
    await createTask("after the stop");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(publisher.published).toHaveLength(1);
  });
});
