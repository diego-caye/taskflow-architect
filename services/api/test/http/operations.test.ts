import { describe, expect, it } from "vitest";
import { buildTestApp } from "../support/test-app.js";

describe("health", () => {
  it("stays ready without the message broker, because events wait in the outbox", async () => {
    const { app } = await buildTestApp();
    const response = await app.inject({ url: "/health/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", database: "up", messageBroker: "down" });
  });

  it("is not ready, but still alive, without the database", async () => {
    const { app } = await buildTestApp({ isDatabaseUp: () => Promise.resolve(false) });

    expect((await app.inject({ url: "/health/ready" })).statusCode).toBe(503);
    expect((await app.inject({ url: "/health/live" })).statusCode).toBe(200);
  });
});

describe("OpenAPI document", () => {
  it("describes every public endpoint", async () => {
    const { app } = await buildTestApp({ docsEnabled: true });
    const response = await app.inject({ url: "/api/docs/json" });
    const { paths } = response.json<{ paths: Record<string, object> }>();

    const operations = Object.entries(paths)
      .filter(([path]) => path.startsWith("/api/v1"))
      .flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method} ${path}`));
    expect(operations.sort()).toEqual([
      "delete /api/v1/tasks/{id}",
      "get /api/v1/reports/tasks",
      "get /api/v1/tasks/",
      "get /api/v1/tasks/{id}",
      "patch /api/v1/tasks/{id}/status",
      "post /api/v1/auth/login",
      "post /api/v1/auth/register",
      "post /api/v1/tasks/",
    ]);
  });

  it("is not published unless it is enabled", async () => {
    const { app } = await buildTestApp();
    expect((await app.inject({ url: "/api/docs/json" })).statusCode).toBe(404);
  });
});
