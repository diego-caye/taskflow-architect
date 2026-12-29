import type { Task, TaskStatus } from "../domain/task.js";
import type { User } from "../domain/user.js";
import type { TaskEvent } from "./task-event.js";

export interface TaskListQuery {
  userId: string;
  status?: TaskStatus | undefined;
  limit: number;
  offset: number;
}

export interface TaskPage {
  items: Task[];
  total: number;
}

export interface TaskRepository {
  /** Returns null when the task does not exist or belongs to someone else. */
  findOwned(id: string, userId: string): Promise<Task | null>;
  list(query: TaskListQuery): Promise<TaskPage>;
  /**
   * Stores the task and its event atomically.
   * @throws VersionConflictError if the stored task is not the version this change started from.
   */
  save(task: Task, event: TaskEvent): Promise<void>;
  /** Removes the task and stores its event atomically, with the same version check as `save`. */
  delete(task: Task, event: TaskEvent): Promise<void>;
}

export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  /** @throws EmailAlreadyRegisteredError */
  add(user: User): Promise<void>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
}

export interface AccessToken {
  accessToken: string;
  expiresInSeconds: number;
}

export interface TokenService {
  issue(userId: string): Promise<AccessToken>;
  /** @throws UnauthorizedError */
  verify(token: string): Promise<{ userId: string }>;
}

export const REPORT_FORMATS = ["json", "csv"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface ReportDocument {
  contentType: string;
  /** Bytes, because a format does not have to be text. */
  body: Uint8Array;
}

export interface ReportGateway {
  /** @throws ReportUnavailableError */
  fetchTaskReport(
    query: { userId: string; format: ReportFormat },
    correlationId: string,
  ): Promise<ReportDocument>;
}

export interface Clock {
  now(): Date;
}
