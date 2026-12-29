import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError, InvalidTaskError } from "../../src/domain/errors.js";
import { Task, TITLE_MAX_LENGTH, type TaskStatus } from "../../src/domain/task.js";

const createdAt = new Date("2026-01-10T09:00:00.000Z");
const later = new Date("2026-01-10T10:30:00.000Z");

const newTask = (title = "Write the report") =>
  Task.create({ id: "task-1", userId: "user-1", title, now: createdAt });

function taskIn(status: TaskStatus): Task {
  return status === "pending" ? newTask() : newTask().changeStatus(status, createdAt);
}

describe("Task.create", () => {
  it("starts pending, at version 1 and without completion date", () => {
    expect(newTask("  Write the report  ")).toMatchObject({
      title: "Write the report",
      status: "pending",
      version: 1,
      completedAt: null,
    });
  });

  it.each(["", "   ", "x".repeat(TITLE_MAX_LENGTH + 1)])("rejects the title %j", (title) => {
    expect(() => newTask(title)).toThrow(InvalidTaskError);
  });
});

describe("Task.changeStatus", () => {
  it.each<[TaskStatus, TaskStatus]>([
    ["pending", "in_progress"],
    ["pending", "completed"],
    ["in_progress", "completed"],
  ])("allows %s -> %s", (from, to) => {
    expect(taskIn(from).changeStatus(to, later).status).toBe(to);
  });

  it.each<[TaskStatus, TaskStatus]>([
    ["pending", "pending"],
    ["in_progress", "pending"],
    ["in_progress", "in_progress"],
    ["completed", "pending"],
    ["completed", "in_progress"],
    ["completed", "completed"],
  ])("rejects %s -> %s", (from, to) => {
    expect(() => taskIn(from).changeStatus(to, later)).toThrow(InvalidStatusTransitionError);
  });

  it("records when the task was completed and leaves the original untouched", () => {
    const pending = newTask();
    const completed = pending.changeStatus("completed", later);

    expect(completed).toMatchObject({
      version: 2,
      updatedAt: later,
      completedAt: later,
      createdAt,
    });
    expect(pending).toMatchObject({ status: "pending", version: 1, completedAt: null });
  });

  it("does not set a completion date when the task only starts", () => {
    expect(newTask().changeStatus("in_progress", later).completedAt).toBeNull();
  });
});

describe("Task.markDeleted", () => {
  it("increments the version so that consumers can order the deletion", () => {
    const completed = taskIn("completed");
    expect(completed.markDeleted(later)).toMatchObject({ status: "completed", version: 3 });
  });
});
