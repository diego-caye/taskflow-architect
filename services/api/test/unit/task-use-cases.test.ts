import { beforeEach, describe, expect, it } from "vitest";
import { TaskNotFoundError, VersionConflictError } from "../../src/application/errors.js";
import { ChangeTaskStatus } from "../../src/application/tasks/change-task-status.js";
import { CreateTask } from "../../src/application/tasks/create-task.js";
import { DeleteTask } from "../../src/application/tasks/delete-task.js";
import { GetTask } from "../../src/application/tasks/get-task.js";
import { ListTasks } from "../../src/application/tasks/list-tasks.js";
import { InvalidStatusTransitionError } from "../../src/domain/errors.js";
import { contractViolations } from "../support/contract.js";
import { InMemoryTaskRepository, ManualClock } from "../support/fakes.js";

const alice = { userId: "0b9c1f0e-6f0e-4d53-9d0a-1f6d1c1f0a01", correlationId: "req-alice" };
const bob = { userId: "0b9c1f0e-6f0e-4d53-9d0a-1f6d1c1f0a02", correlationId: "req-bob" };
const ONE_HOUR = 3_600_000;

let tasks: InMemoryTaskRepository;
let clock: ManualClock;
let createTask: CreateTask;
let changeStatus: ChangeTaskStatus;
let deleteTask: DeleteTask;

beforeEach(() => {
  tasks = new InMemoryTaskRepository();
  clock = new ManualClock();
  createTask = new CreateTask(tasks, clock);
  changeStatus = new ChangeTaskStatus(tasks, clock);
  deleteTask = new DeleteTask(tasks, clock);
});

describe("events", () => {
  it("publishes exactly one contract-compliant event per change", async () => {
    const { id } = await createTask.execute({ title: "Report", description: "secret" }, alice);
    clock.advance(ONE_HOUR);
    await changeStatus.execute({ id, status: "in_progress" }, alice);
    clock.advance(ONE_HOUR);
    await changeStatus.execute({ id, status: "completed" }, alice);
    await deleteTask.execute(id, alice);

    expect(tasks.events.map((event) => [event.type, event.task.version])).toEqual([
      ["task.created", 1],
      ["task.status_changed", 2],
      ["task.completed", 3],
      ["task.deleted", 4],
    ]);
    expect(tasks.events.flatMap(contractViolations)).toEqual([]);
    expect(new Set(tasks.events.map((event) => event.eventId)).size).toBe(4);
  });

  it("carries the correlation id and none of the text written by the user", async () => {
    await createTask.execute({ title: "Buy a gift", description: "for Ana" }, alice);

    expect(tasks.events[0]?.correlationId).toBe("req-alice");
    expect(JSON.stringify(tasks.events[0])).not.toMatch(/gift|Ana/);
  });

  it("publishes nothing when the change is rejected", async () => {
    const { id } = await createTask.execute({ title: "Report" }, alice);
    await changeStatus.execute({ id, status: "completed" }, alice);

    await expect(changeStatus.execute({ id, status: "pending" }, alice)).rejects.toThrow(
      InvalidStatusTransitionError,
    );
    expect(tasks.events).toHaveLength(2);
  });
});

describe("ownership", () => {
  it("treats a task of another user as nonexistent", async () => {
    const { id } = await createTask.execute({ title: "Private" }, alice);

    await expect(new GetTask(tasks).execute(id, bob)).rejects.toThrow(TaskNotFoundError);
    await expect(changeStatus.execute({ id, status: "completed" }, bob)).rejects.toThrow(
      TaskNotFoundError,
    );
    await expect(deleteTask.execute(id, bob)).rejects.toThrow(TaskNotFoundError);
    expect(await new GetTask(tasks).execute(id, alice)).toMatchObject({ status: "pending" });
  });

  it("lists only the tasks of the requesting user", async () => {
    await createTask.execute({ title: "From Alice" }, alice);
    await createTask.execute({ title: "From Bob" }, bob);

    const page = await new ListTasks(tasks).execute({ limit: 20, offset: 0 }, bob);

    expect(page.total).toBe(1);
    expect(page.items[0]?.title).toBe("From Bob");
  });
});

describe("concurrency", () => {
  it("rejects the second of two changes that started from the same version", async () => {
    const { id } = await createTask.execute({ title: "Contended" }, alice);

    const results = await Promise.allSettled([
      changeStatus.execute({ id, status: "in_progress" }, alice),
      changeStatus.execute({ id, status: "completed" }, alice),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
      VersionConflictError,
    );
    expect(tasks.events).toHaveLength(2);
  });
});

describe("deletion", () => {
  it("makes the task unreachable", async () => {
    const { id } = await createTask.execute({ title: "Temporary" }, alice);
    await deleteTask.execute(id, alice);

    await expect(deleteTask.execute(id, alice)).rejects.toThrow(TaskNotFoundError);
  });
});
