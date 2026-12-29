import type { TaskListQuery, TaskPage, TaskRepository } from "../ports.js";
import type { RequestContext } from "../request-context.js";

export type ListTasksInput = Omit<TaskListQuery, "userId">;

export class ListTasks {
  constructor(private readonly tasks: TaskRepository) {}

  execute(input: ListTasksInput, { userId }: RequestContext): Promise<TaskPage> {
    return this.tasks.list({ ...input, userId });
  }
}
