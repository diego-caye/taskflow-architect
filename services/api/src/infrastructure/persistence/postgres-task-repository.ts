import type pg from "pg";
import { VersionConflictError } from "../../application/errors.js";
import type { TaskListQuery, TaskPage, TaskRepository } from "../../application/ports.js";
import {
  createTaskEvent,
  type TaskEvent,
  type TaskEventType,
} from "../../application/task-event.js";
import { Task, type TaskStatus } from "../../domain/task.js";
import { inTransaction } from "./database.js";

interface TaskRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  version: number;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

const COLUMNS =
  "id, user_id, title, description, status, version, created_at, updated_at, completed_at";

/** The event that leaves a task in each status. */
const EVENT_TYPES: Record<TaskStatus, TaskEventType> = {
  pending: "task.created",
  in_progress: "task.status_changed",
  completed: "task.completed",
};

const REPUBLISH_BATCH_SIZE = 500;

function toTask(row: TaskRow): Task {
  return Task.restore({
    id: row.id,
    userId: row.user_id,
    title: row.title,
    description: row.description,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  });
}

export class PostgresTaskRepository implements TaskRepository {
  constructor(private readonly pool: pg.Pool) {}

  async findOwned(id: string, userId: string): Promise<Task | null> {
    const { rows } = await this.pool.query<TaskRow>(
      `SELECT ${COLUMNS} FROM tasks WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return rows[0] ? toTask(rows[0]) : null;
  }

  async list({ userId, status, limit, offset }: TaskListQuery): Promise<TaskPage> {
    const filter = "WHERE user_id = $1 AND ($2::text IS NULL OR status = $2)";
    const [page, count] = await Promise.all([
      this.pool.query<TaskRow>(
        `SELECT ${COLUMNS} FROM tasks ${filter} ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
        [userId, status ?? null, limit, offset],
      ),
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM tasks ${filter}`, [
        userId,
        status ?? null,
      ]),
    ]);
    return { items: page.rows.map(toTask), total: count.rows[0]?.total ?? 0 };
  }

  save(task: Task, event: TaskEvent): Promise<void> {
    return inTransaction(this.pool, async (client) => {
      if (task.version === 1) await insertTask(client, task);
      else await updateTask(client, task);
      await appendToOutbox(client, event);
    });
  }

  delete(task: Task, event: TaskEvent): Promise<void> {
    return inTransaction(this.pool, async (client) => {
      const { rowCount } = await client.query("DELETE FROM tasks WHERE id = $1 AND version = $2", [
        task.id,
        task.version - 1,
      ]);
      if (rowCount === 0) throw new VersionConflictError();
      await appendToOutbox(client, event);
    });
  }

  /**
   * Queues again the last event of every task, for a consumer that lost its data or is new. It is
   * safe while the API is running: a consumer ignores the versions that it already has.
   */
  async republishAll(correlationId: string): Promise<number> {
    let total = 0;
    let lastId = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const { rows } = await this.pool.query<TaskRow>(
        `SELECT ${COLUMNS} FROM tasks WHERE id > $1 ORDER BY id LIMIT $2`,
        [lastId, REPUBLISH_BATCH_SIZE],
      );
      const last = rows.at(-1);
      if (!last) return total;

      const events = rows
        .map(toTask)
        .map((task) =>
          createTaskEvent(EVENT_TYPES[task.status], task, { userId: task.userId, correlationId }),
        );
      await this.pool.query("INSERT INTO outbox (payload) SELECT unnest($1::jsonb[])", [events]);
      total += events.length;
      lastId = last.id;
    }
  }
}

async function insertTask(client: pg.PoolClient, task: Task): Promise<void> {
  await client.query(`INSERT INTO tasks (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
    task.id,
    task.userId,
    task.title,
    task.description,
    task.status,
    task.version,
    task.createdAt,
    task.updatedAt,
    task.completedAt,
  ]);
}

async function updateTask(client: pg.PoolClient, task: Task): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE tasks
        SET title = $3, description = $4, status = $5, version = $6, updated_at = $7,
            completed_at = $8
      WHERE id = $1 AND version = $2`,
    [
      task.id,
      task.version - 1,
      task.title,
      task.description,
      task.status,
      task.version,
      task.updatedAt,
      task.completedAt,
    ],
  );
  if (rowCount === 0) throw new VersionConflictError();
}

async function appendToOutbox(client: pg.PoolClient, event: TaskEvent): Promise<void> {
  await client.query("INSERT INTO outbox (payload) VALUES ($1)", [event]);
}
