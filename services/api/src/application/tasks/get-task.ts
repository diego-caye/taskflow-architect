import type { Task } from "../../domain/task.js";
import { TaskNotFoundError } from "../errors.js";
import type { TaskRepository } from "../ports.js";
import type { RequestContext } from "../request-context.js";

export class GetTask {
  constructor(private readonly tasks: TaskRepository) {}

  async execute(id: string, { userId }: RequestContext): Promise<Task> {
    const task = await this.tasks.findOwned(id, userId);
    if (!task) throw new TaskNotFoundError();
    return task;
  }
}
