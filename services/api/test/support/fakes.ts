import {
  EmailAlreadyRegisteredError,
  UnauthorizedError,
  VersionConflictError,
} from "../../src/application/errors.js";
import type {
  AccessToken,
  Clock,
  PasswordHasher,
  TaskListQuery,
  TaskPage,
  TaskRepository,
  TokenService,
  UserRepository,
} from "../../src/application/ports.js";
import type { TaskEvent } from "../../src/application/task-event.js";
import type { Task } from "../../src/domain/task.js";
import type { User } from "../../src/domain/user.js";

export class InMemoryTaskRepository implements TaskRepository {
  readonly events: TaskEvent[] = [];
  private readonly tasks = new Map<string, Task>();

  findOwned(id: string, userId: string): Promise<Task | null> {
    const task = this.tasks.get(id);
    return Promise.resolve(task?.userId === userId ? task : null);
  }

  list({ userId, status, limit, offset }: TaskListQuery): Promise<TaskPage> {
    const matches = [...this.tasks.values()]
      .filter((task) => task.userId === userId && (!status || task.status === status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
    return Promise.resolve({
      items: matches.slice(offset, offset + limit),
      total: matches.length,
    });
  }

  save(task: Task, event: TaskEvent): Promise<void> {
    return this.commit(task, event, () => this.tasks.set(task.id, task));
  }

  delete(task: Task, event: TaskEvent): Promise<void> {
    return this.commit(task, event, () => this.tasks.delete(task.id));
  }

  // Without any await between check and write, like the single UPDATE of the real repository.
  private commit(task: Task, event: TaskEvent, apply: () => void): Promise<void> {
    const storedVersion = this.tasks.get(task.id)?.version ?? 0;
    if (storedVersion !== task.version - 1) return Promise.reject(new VersionConflictError());
    apply();
    this.events.push(event);
    return Promise.resolve();
  }
}

export class InMemoryUserRepository implements UserRepository {
  private readonly users = new Map<string, User>();

  findByEmail(email: string): Promise<User | null> {
    return Promise.resolve(this.users.get(email) ?? null);
  }

  add(user: User): Promise<void> {
    if (this.users.has(user.email)) return Promise.reject(new EmailAlreadyRegisteredError());
    this.users.set(user.email, user);
    return Promise.resolve();
  }
}

export class FakePasswordHasher implements PasswordHasher {
  verifications = 0;

  hash(password: string): Promise<string> {
    return Promise.resolve(`hashed:${password}`);
  }

  verify(hash: string, password: string): Promise<boolean> {
    this.verifications += 1;
    return Promise.resolve(hash === `hashed:${password}`);
  }
}

export class FakeTokenService implements TokenService {
  issue(userId: string): Promise<AccessToken> {
    return Promise.resolve({ accessToken: `token-for:${userId}`, expiresInSeconds: 1800 });
  }

  verify(token: string): Promise<{ userId: string }> {
    const userId = /^token-for:(.+)$/.exec(token)?.[1];
    return userId ? Promise.resolve({ userId }) : Promise.reject(new UnauthorizedError());
  }
}

export class ManualClock implements Clock {
  constructor(private current = new Date("2026-01-10T09:00:00.000Z")) {}

  now(): Date {
    return this.current;
  }

  advance(milliseconds: number): void {
    this.current = new Date(this.current.getTime() + milliseconds);
  }
}
