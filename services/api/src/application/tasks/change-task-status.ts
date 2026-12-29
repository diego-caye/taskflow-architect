import type { Task, TaskStatus } from "../../domain/task.js";
import { TaskNotFoundError } from "../errors.js";
import type { Clock, TaskRepository } from "../ports.js";
import type { RequestContext } from "../request-context.js";
import { createTaskEvent } from "../task-event.js";

export interface ChangeTaskStatusInput {
  id: string;
  status: TaskStatus;
}

export class ChangeTaskStatus {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly clock: Clock,
  ) {}

  async execute({ id, status }: ChangeTaskStatusInput, context: RequestContext): Promise<Task> {
    const current = await this.tasks.findOwned(id, context.userId);
    if (!current) throw new TaskNotFoundError();

    const updated = current.changeStatus(status, this.clock.now());
    const type = updated.status === "completed" ? "task.completed" : "task.status_changed";
    await this.tasks.save(updated, createTaskEvent(type, updated, context));
    return updated;
  }
}
