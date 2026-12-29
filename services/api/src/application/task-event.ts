import type { Task, TaskStatus } from "../domain/task.js";
import type { RequestContext } from "./request-context.js";

export type TaskEventType =
  "task.created" | "task.status_changed" | "task.completed" | "task.deleted";

/** Wire format shared with other services. See contracts/events/task-event.v1.schema.json. */
export interface TaskEvent {
  eventId: string;
  type: TaskEventType;
  schemaVersion: 1;
  occurredAt: string;
  correlationId: string;
  task: {
    id: string;
    userId: string;
    status: TaskStatus;
    version: number;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
  };
}

export function createTaskEvent(
  type: TaskEventType,
  task: Task,
  { correlationId }: RequestContext,
): TaskEvent {
  return {
    eventId: crypto.randomUUID(),
    type,
    schemaVersion: 1,
    occurredAt: task.updatedAt.toISOString(),
    correlationId,
    // Listed field by field: a new task field must not leak to other services by accident.
    task: {
      id: task.id,
      userId: task.userId,
      status: task.status,
      version: task.version,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
      completedAt: task.completedAt?.toISOString() ?? null,
    },
  };
}
