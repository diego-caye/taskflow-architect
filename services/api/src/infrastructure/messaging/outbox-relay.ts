import { setTimeout as sleep } from "node:timers/promises";
import type pg from "pg";
import type { TaskEvent } from "../../application/task-event.js";
import type { Logger } from "../logger.js";
import { inTransaction } from "../persistence/database.js";

export interface EventPublisher {
  connect(): Promise<void>;
  /** Resolves only when the broker has taken responsibility for every event. */
  publish(events: readonly TaskEvent[]): Promise<void>;
}

const POLL_INTERVAL_MS = 500;
const MAX_BACKOFF_MS = 10_000;
const BATCH_SIZE = 100;
const BACKLOG_REPORT_INTERVAL_MS = 60_000;
const PURGE_INTERVAL_MS = 3_600_000;
const RETENTION_DAYS = 7;

/** Moves events from the outbox table to the broker. Several API replicas can run it at once. */
export class OutboxRelay {
  private readonly stopping = new AbortController();
  private running: Promise<void> | undefined;
  private lastBacklogReport = 0;
  private lastPurge = 0;

  constructor(
    private readonly pool: pg.Pool,
    private readonly publisher: EventPublisher,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.running ??= this.run();
  }

  /** Waits for the batch in progress, so a clean shutdown does not cause duplicates. */
  async stop(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  async publishPending(): Promise<number> {
    await this.publisher.connect();
    const events = await inTransaction(this.pool, async (client) => {
      // SKIP LOCKED lets another replica take the next rows instead of waiting for these.
      const { rows } = await client.query<{ id: string; payload: TaskEvent }>(
        `SELECT id, payload FROM outbox
          WHERE published_at IS NULL
          ORDER BY id
          LIMIT $1
          FOR UPDATE SKIP LOCKED`,
        [BATCH_SIZE],
      );
      if (rows.length === 0) return [];

      const batch = rows.map((row) => row.payload);
      // If this throws, or the process dies before COMMIT, the rows stay pending: an event can be
      // published twice but never lost.
      await this.publisher.publish(batch);
      await client.query("UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])", [
        rows.map((row) => row.id),
      ]);
      return batch;
    });

    for (const { eventId, type, correlationId } of events) {
      this.logger.info({ eventId, type, correlationId }, "event published");
    }
    return events.length;
  }

  private async run(): Promise<void> {
    let failures = 0;
    while (!this.stopping.signal.aborted) {
      let delay = POLL_INTERVAL_MS;
      try {
        await this.reportBacklog();
        const published = await this.publishPending();
        if (published === BATCH_SIZE) delay = 0;
        await this.purgePublished();
        if (failures > 0) this.logger.info("outbox relay recovered");
        failures = 0;
      } catch (error) {
        failures += 1;
        delay = Math.min(POLL_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS);
        this.logger.warn({ err: error, retryInMs: delay }, "outbox relay failed, events are kept");
      }
      await sleep(delay, undefined, { signal: this.stopping.signal }).catch(() => undefined);
    }
  }

  /** Feeds the alarm for events that do not leave. Nothing else would show it: the API still works. */
  private async reportBacklog(): Promise<void> {
    if (Date.now() - this.lastBacklogReport < BACKLOG_REPORT_INTERVAL_MS) return;
    const { rows } = await this.pool.query<{ seconds: number }>(
      `SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0)::int AS seconds
         FROM outbox WHERE published_at IS NULL`,
    );
    this.logger.info({ outboxOldestSeconds: rows[0]?.seconds }, "outbox backlog");
    this.lastBacklogReport = Date.now();
  }

  private async purgePublished(): Promise<void> {
    if (Date.now() - this.lastPurge < PURGE_INTERVAL_MS) return;
    await this.pool.query(
      "DELETE FROM outbox WHERE published_at < now() - make_interval(days => $1)",
      [RETENTION_DAYS],
    );
    this.lastPurge = Date.now();
  }
}
