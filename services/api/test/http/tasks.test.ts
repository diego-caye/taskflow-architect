import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryTaskRepository } from "../support/fakes.js";
import { buildTestApp, problemOf } from "../support/test-app.js";

interface TaskBody {
  id: string;
  title: string;
  status: string;
  completedAt: string | null;
}

let context: Awaited<ReturnType<typeof buildTestApp>>;
let ana: Awaited<ReturnType<typeof context.signIn>>;

beforeEach(async () => {
  context = await buildTestApp();
  ana = await context.signIn("ana@example.com");
});

const createTask = async (title: string, headers = ana.headers) => {
  const response = await context.app.inject({
    method: "POST",
    url: "/api/v1/tasks",
    headers,
    payload: { title },
  });
  return response.json<TaskBody>();
};

const setStatus = (id: string, status: string, headers = ana.headers) =>
  context.app.inject({
    method: "PATCH",
    url: `/api/v1/tasks/${id}/status`,
    headers,
    payload: { status },
  });

describe("task lifecycle", () => {
  it("creates, reads, completes and deletes a task", async () => {
    const { app, clock } = context;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      headers: ana.headers,
      payload: { title: "Write docs", description: "README first" },
    });
    expect(created.statusCode).toBe(201);
    const task = created.json<TaskBody>();
    expect(created.headers.location).toBe(`/api/v1/tasks/${task.id}`);

    clock.advance(60_000);
    const completed = await setStatus(task.id, "completed");
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      status: "completed",
      completedAt: "2026-01-10T09:01:00.000Z",
    });

    const url = `/api/v1/tasks/${task.id}`;
    const read = await app.inject({ url, headers: ana.headers });
    expect(read.json()).toEqual(completed.json());

    expect((await app.inject({ method: "DELETE", url, headers: ana.headers })).statusCode).toBe(
      204,
    );
    expect((await app.inject({ url, headers: ana.headers })).statusCode).toBe(404);
  });

  it("answers 409 to a transition that is not allowed", async () => {
    const { id } = await createTask("Done");
    await setStatus(id, "completed");

    expect(problemOf(await setStatus(id, "in_progress"))).toMatchObject({
      type: "urn:taskflow:problem:invalid-status-transition",
      status: 409,
    });
  });
});

describe("ownership", () => {
  it("hides the tasks of other users behind the same 404 as a missing task", async () => {
    const { app, signIn } = context;
    const bob = await signIn("bob@example.com");
    const { id } = await createTask("Private");
    const url = `/api/v1/tasks/${id}`;
    const missing = "/api/v1/tasks/00000000-0000-4000-8000-000000000000";

    const expected = problemOf(await app.inject({ url: missing, headers: bob.headers }));
    expect(expected.type).toBe("urn:taskflow:problem:task-not-found");

    for (const response of [
      await app.inject({ url, headers: bob.headers }),
      await app.inject({ method: "DELETE", url, headers: bob.headers }),
      await setStatus(id, "completed", bob.headers),
    ]) {
      expect(problemOf(response)).toMatchObject({ type: expected.type, detail: expected.detail });
    }
    expect((await app.inject({ url, headers: ana.headers })).json()).toMatchObject({
      status: "pending",
    });
  });
});

describe("GET /tasks", () => {
  it("filters by status and paginates from newest to oldest", async () => {
    const { app, clock } = context;
    const ids: string[] = [];
    for (const title of ["first", "second", "third"]) {
      ids.push((await createTask(title)).id);
      clock.advance(1000);
    }
    await setStatus(ids[0] ?? "", "completed");

    const list = async (query: string) => {
      const response = await app.inject({ url: `/api/v1/tasks?${query}`, headers: ana.headers });
      const { items, total } = response.json<{ items: TaskBody[]; total: number }>();
      return { titles: items.map((item) => item.title), total };
    };

    expect(await list("limit=2")).toEqual({ titles: ["third", "second"], total: 3 });
    expect(await list("limit=2&offset=2")).toEqual({ titles: ["first"], total: 3 });
    expect(await list("status=completed")).toEqual({ titles: ["first"], total: 1 });
  });

  it.each(["status=done", "limit=0", "limit=101", "offset=-1", "userId=someone-else"])(
    "rejects ?%s",
    async (query) => {
      const response = await context.app.inject({
        url: `/api/v1/tasks?${query}`,
        headers: ana.headers,
      });
      expect(problemOf(response).status).toBe(400);
    },
  );
});

describe("invalid input", () => {
  it.each<[string, object, string]>([
    ["a missing title", {}, "title"],
    ["a blank title", { title: "   " }, "title"],
    ["an unknown field", { title: "Ok", owner: "bob" }, "owner"],
    // PostgreSQL would reject this character, and the client would get a 500.
    ["a NUL in the title", { title: "a\u0000b" }, "title"],
    ["a NUL in the description", { title: "Ok", description: "a\u0000b" }, "description"],
  ])("rejects %s and names the field", async (_case, payload, field) => {
    const response = await context.app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      headers: ana.headers,
      payload,
    });
    expect(problemOf(response)).toMatchObject({ status: 400, errors: [{ field }] });
  });

  it.each<[string, string, string, number]>([
    ["malformed JSON", "application/json", "{", 400],
    ["another media type", "text/plain", "title", 415],
    ["an oversized body", "application/json", JSON.stringify({ title: "x".repeat(40_000) }), 413],
  ])("translates %s into a problem document", async (_case, contentType, payload, status) => {
    const response = await context.app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      headers: { ...ana.headers, "content-type": contentType },
      payload,
    });
    expect(problemOf(response).status).toBe(status);
  });

  it("rejects an id that is not a UUID before reaching the database", async () => {
    const response = await context.app.inject({ url: "/api/v1/tasks/1", headers: ana.headers });
    expect(problemOf(response).status).toBe(400);
  });
});

describe("correlation id", () => {
  const createWith = (correlationId: string) =>
    context.app.inject({
      method: "POST",
      url: "/api/v1/tasks",
      headers: { ...ana.headers, "x-correlation-id": correlationId },
      payload: { title: "Traced" },
    });

  it("travels from the request to the response and the event", async () => {
    const response = await createWith("trace-42");
    expect(response.headers["x-correlation-id"]).toBe("trace-42");
    expect(context.events[0]?.correlationId).toBe("trace-42");
  });

  it("is replaced when the client sends something unsafe", async () => {
    const response = await createWith('x" injected="true');
    expect(response.headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("unexpected failures", () => {
  it("answers 500 without leaking internal details", async () => {
    class BrokenRepository extends InMemoryTaskRepository {
      override list(): Promise<never> {
        return Promise.reject(new Error("password authentication failed for user taskflow_api"));
      }
    }
    const { app, signIn } = await buildTestApp({ tasks: new BrokenRepository() });
    const { headers } = await signIn("ana@example.com");
    const response = await app.inject({ url: "/api/v1/tasks", headers });

    expect(problemOf(response)).toMatchObject({
      type: "urn:taskflow:problem:internal-error",
      status: 500,
    });
    expect(response.body).not.toMatch(/taskflow_api|stack|\.ts/);
  });

  it("answers 404 as a problem document for unknown routes", async () => {
    const response = await context.app.inject({ url: "/api/v1/nothing-here" });
    expect(problemOf(response).type).toBe("urn:taskflow:problem:route-not-found");
  });
});
