import { beforeEach, describe, expect, it } from "vitest";
import { VersionConflictError } from "../../src/application/errors.js";
import type { TaskRepository } from "../../src/application/ports.js";
import { createTaskEvent, type TaskEvent } from "../../src/application/task-event.js";
import { Task } from "../../src/domain/task.js";

interface Subject {
  repository: TaskRepository;
  ownerId: string;
  strangerId: string;
  storedEvents: () => Promise<TaskEvent[]>;
}

const start = new Date("2026-01-10T09:00:00.123Z");
const later = new Date("2026-01-10T10:00:00.456Z");

/**
 * Runs against the in-memory fake and against PostgreSQL. It is what justifies trusting the fake
 * in the use case tests.
 */
export function describeTaskRepository(name: string, setUp: () => Promise<Subject>): void {
  describe(name, () => {
    let subject: Subject;
    beforeEach(async () => {
      subject = await setUp();
    });

    const event = (type: TaskEvent["type"], task: Task) =>
      createTaskEvent(type, task, { userId: task.userId, correlationId: "req-1" });

    const newTask = (title: string, now = start, userId = subject.ownerId) =>
      Task.create({ id: crypto.randomUUID(), userId, title, description: "Details", now });

    const saveNew = async (task: Task) => {
      await subject.repository.save(task, event("task.created", task));
      return task;
    };

    it("returns a task exactly as it was saved, together with its event", async () => {
      const task = await saveNew(newTask("Original"));
      const completed = task.changeStatus("completed", later);
      const completedEvent = event("task.completed", completed);
      await subject.repository.save(completed, completedEvent);

      expect(await subject.repository.findOwned(task.id, subject.ownerId)).toEqual(completed);
      expect(await subject.storedEvents()).toEqual([
        expect.objectContaining({ type: "task.created" }),
        completedEvent,
      ]);
    });

    it("finds nothing for another user", async () => {
      const task = await saveNew(newTask("Private"));
      expect(await subject.repository.findOwned(task.id, subject.strangerId)).toBeNull();
    });

    it("rejects a change based on an outdated version and stores no event for it", async () => {
      const task = await saveNew(newTask("Contended"));
      const winner = task.changeStatus("in_progress", later);
      const loser = task.changeStatus("completed", later);
      await subject.repository.save(winner, event("task.status_changed", winner));

      await expect(subject.repository.save(loser, event("task.completed", loser))).rejects.toThrow(
        VersionConflictError,
      );
      const outdatedDelete = task.markDeleted(later);
      await expect(
        subject.repository.delete(outdatedDelete, event("task.deleted", outdatedDelete)),
      ).rejects.toThrow(VersionConflictError);

      expect(await subject.repository.findOwned(task.id, subject.ownerId)).toEqual(winner);
      expect(await subject.storedEvents()).toHaveLength(2);
    });

    it("deletes the task and keeps the event", async () => {
      const task = await saveNew(newTask("Temporary"));
      const deleted = task.markDeleted(later);
      await subject.repository.delete(deleted, event("task.deleted", deleted));

      expect(await subject.repository.findOwned(task.id, subject.ownerId)).toBeNull();
      expect((await subject.storedEvents()).at(-1)).toMatchObject({
        type: "task.deleted",
        task: { version: 2 },
      });
    });

    it("lists by owner and status, newest first, with the total beyond the page", async () => {
      for (const [index, title] of ["first", "second", "third"].entries()) {
        await saveNew(newTask(title, new Date(start.getTime() + index)));
      }
      await saveNew(newTask("not mine", start, subject.strangerId));
      const query = { userId: subject.ownerId, limit: 2, offset: 0 };

      const page = await subject.repository.list(query);
      expect(page.items.map((task) => task.title)).toEqual(["third", "second"]);
      expect(page.total).toBe(3);

      expect(await subject.repository.list({ ...query, offset: 10 })).toEqual({
        items: [],
        total: 3,
      });
      expect(await subject.repository.list({ ...query, status: "completed" })).toEqual({
        items: [],
        total: 0,
      });
    });
  });
}
