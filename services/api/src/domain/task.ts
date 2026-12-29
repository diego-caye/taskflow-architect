import { InvalidStatusTransitionError, InvalidTaskError } from "./errors.js";

export const TASK_STATUSES = ["pending", "in_progress", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TITLE_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 2000;

const ALLOWED_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ["in_progress", "completed"],
  in_progress: ["completed"],
  completed: [],
};

export interface TaskProps {
  id: string;
  userId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

export interface NewTask {
  id: string;
  userId: string;
  title: string;
  description?: string | null;
  now: Date;
}

/** Immutable: every change returns a new task with the next version. */
export class Task implements Readonly<TaskProps> {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: TaskStatus;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly completedAt: Date | null;

  private constructor(props: TaskProps) {
    this.id = props.id;
    this.userId = props.userId;
    this.title = props.title;
    this.description = props.description;
    this.status = props.status;
    this.version = props.version;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.completedAt = props.completedAt;
  }

  static create({ id, userId, title, description, now }: NewTask): Task {
    const trimmedTitle = title.trim();
    const trimmedDescription = description?.trim() || null;

    if (trimmedTitle.length === 0 || trimmedTitle.length > TITLE_MAX_LENGTH) {
      throw new InvalidTaskError(
        `The title must have between 1 and ${TITLE_MAX_LENGTH} characters.`,
      );
    }
    if (trimmedDescription && trimmedDescription.length > DESCRIPTION_MAX_LENGTH) {
      throw new InvalidTaskError(
        `The description must have at most ${DESCRIPTION_MAX_LENGTH} characters.`,
      );
    }

    return new Task({
      id,
      userId,
      title: trimmedTitle,
      description: trimmedDescription,
      status: "pending",
      version: 1,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
  }

  /** Rebuilds a task that was already validated when it was stored. */
  static restore(props: TaskProps): Task {
    return new Task(props);
  }

  changeStatus(next: TaskStatus, now: Date): Task {
    if (!ALLOWED_TRANSITIONS[this.status].includes(next)) {
      throw new InvalidStatusTransitionError(this.status, next);
    }
    return this.nextVersion(now, {
      status: next,
      completedAt: next === "completed" ? now : null,
    });
  }

  /** Deleting is a change like any other: consumers order it by version. */
  markDeleted(now: Date): Task {
    return this.nextVersion(now, {});
  }

  private nextVersion(now: Date, changes: Partial<TaskProps>): Task {
    return new Task({ ...this, ...changes, updatedAt: now, version: this.version + 1 });
  }
}
