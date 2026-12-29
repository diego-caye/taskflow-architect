import { Task } from "../../domain/task.js";
import type { Clock, TaskRepository } from "../ports.js";
import type { RequestContext } from "../request-context.js";
import { createTaskEvent } from "../task-event.js";

export interface CreateTaskInput {
  title: string;
  description?: string | null | undefined;
}

export class CreateTask {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly clock: Clock,
  ) {}

  async execute({ title, description }: CreateTaskInput, context: RequestContext): Promise<Task> {
    const task = Task.create({
      id: crypto.randomUUID(),
      userId: context.userId,
      title,
      description: description ?? null,
      now: this.clock.now(),
    });
    await this.tasks.save(task, createTaskEvent("task.created", task, context));
    return task;
  }
}
