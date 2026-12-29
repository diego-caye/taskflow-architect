import { TaskNotFoundError } from "../errors.js";
import type { Clock, TaskRepository } from "../ports.js";
import type { RequestContext } from "../request-context.js";
import { createTaskEvent } from "../task-event.js";

export class DeleteTask {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly clock: Clock,
  ) {}

  async execute(id: string, context: RequestContext): Promise<void> {
    const current = await this.tasks.findOwned(id, context.userId);
    if (!current) throw new TaskNotFoundError();

    const deleted = current.markDeleted(this.clock.now());
    await this.tasks.delete(deleted, createTaskEvent("task.deleted", deleted, context));
  }
}
