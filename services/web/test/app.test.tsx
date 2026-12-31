import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../src/api/types";
import { App } from "../src/App";
import { session } from "../src/session";

const task = (title: string, status: Task["status"] = "pending"): Task => ({
  id: title.toLowerCase().replaceAll(" ", "-"),
  title,
  description: null,
  status,
  createdAt: "2026-01-10T09:00:00.000Z",
  updatedAt: "2026-01-10T09:00:00.000Z",
  completedAt: status === "completed" ? "2026-01-10T10:00:00.000Z" : null,
});

const problem = (status: number, code: string) =>
  Response.json({ type: `urn:taskflow:problem:${code}`, correlationId: "req-7" }, { status });

/** A tiny API: enough behavior to follow what the user sees after each action. */
class FakeApi {
  tasks: Task[] = [];
  failNext: (() => Response) | undefined;
  beforePost: Promise<void> | undefined;
  readonly requests: string[] = [];

  handle = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input as string, "http://localhost");
    const method = init?.method ?? "GET";
    if (method === "POST") await this.beforePost;
    this.requests.push(`${method} ${url.pathname}${url.search}`);
    await Promise.resolve();

    const failure = this.failNext;
    this.failNext = undefined;
    if (failure) return failure();

    const body = init?.body ? (JSON.parse(init.body as string) as Partial<Task>) : {};
    const id = /\/tasks\/([^/]+)/.exec(url.pathname)?.[1];
    if (url.pathname.endsWith("/auth/login")) {
      return Response.json({ accessToken: "token", expiresIn: 1800 });
    }
    if (method === "POST") this.tasks.unshift(task(body.title ?? ""));
    if (method === "PATCH") {
      this.tasks = this.tasks.map((t) => (t.id === id ? task(t.title, body.status) : t));
    }
    const status = url.searchParams.get("status");
    const items = this.tasks.filter((t) => !status || t.status === status);
    return Response.json({ items, total: items.length, limit: 10, offset: 0 });
  };
}

let api: FakeApi;
const user = userEvent.setup();

beforeEach(() => {
  api = new FakeApi();
  vi.stubGlobal("fetch", api.handle);
  session.start({ accessToken: "token", expiresIn: 1800 });
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("task list", () => {
  it("goes from loading to an empty state that says what to do", async () => {
    render(<App />);
    expect(screen.getByText("Cargando tareas…")).toBeTruthy();
    expect(await screen.findByText(/Todavía no tienes tareas/)).toBeTruthy();
  });

  it("offers a retry when the list cannot be loaded", async () => {
    api.tasks = [task("Recovered")];
    api.failNext = () => new Response("<html>502</html>", { status: 502 });
    render(<App />);

    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Reintentar" }));

    expect(await screen.findByText("Recovered")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("creates a task and completes it", async () => {
    render(<App />);
    await user.type(screen.getByLabelText("Título"), "Write docs");
    await user.click(screen.getByRole("button", { name: "Agregar tarea" }));
    await user.click(await screen.findByRole("button", { name: "Completar: Write docs" }));

    expect(await screen.findByText("Completada", { selector: ".status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Completar: Write docs" })).toBeNull();
  });

  it("explains a conflict and shows the current state of the task", async () => {
    api.tasks = [task("Shared")];
    render(<App />);
    const complete = await screen.findByRole("button", { name: "Completar: Shared" });

    api.tasks = [task("Shared", "completed")];
    api.failNext = () => problem(409, "version-conflict");
    await user.click(complete);

    expect((await screen.findByRole("alert")).textContent).toContain("al mismo tiempo");
    expect(await screen.findByText("Completada", { selector: ".status" })).toBeTruthy();
  });

  it("asks the API for the selected status", async () => {
    api.tasks = [task("Open"), task("Done", "completed")];
    render(<App />);
    await screen.findByText("Open");
    await user.selectOptions(screen.getByLabelText("Estado"), "completed");

    expect(await screen.findByText("Done")).toBeTruthy();
    expect(screen.queryByText("Open")).toBeNull();
    expect(api.requests.at(-1)).toContain("status=completed");
  });
});

describe("actions in progress", () => {
  it("does not undo a filter that the user changed while a task was being created", async () => {
    api.tasks = [task("Done", "completed")];
    render(<App />);
    await screen.findByText("Done");
    const { promise, resolve } = Promise.withResolvers<void>();
    api.beforePost = promise;

    await user.type(screen.getByLabelText("Título"), "Slow");
    await user.click(screen.getByRole("button", { name: "Agregar tarea" }));
    await user.selectOptions(screen.getByLabelText("Estado"), "completed");
    resolve();

    await vi.waitFor(() => expect(api.requests.at(-2)).toContain("POST"));
    expect(api.requests.at(-1)).toContain("status=completed");
    expect(screen.getByLabelText<HTMLSelectElement>("Estado").value).toBe("completed");
  });
});

describe("session", () => {
  it("returns to the login when the session expires, and says why", async () => {
    api.failNext = () => problem(401, "unauthorized");
    render(<App />);

    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
    expect(session.token()).toBeUndefined();

    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Contraseña"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText(/Todavía no tienes tareas/)).toBeTruthy();
  });

  it("keeps the user in the login form when the password is wrong", async () => {
    session.end();
    render(<App />);
    api.failNext = () => problem(401, "invalid-credentials");
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Contraseña"), "wrong one");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    expect((await screen.findByRole("alert")).textContent).toContain("no son correctos");
    expect(screen.queryByText(/Tu sesión expiró/)).toBeNull();
  });

  it("only logs in again when the account was created but the login failed", async () => {
    session.end();
    render(<App />);
    api.failNext = () => {
      api.failNext = () => problem(429, "rate-limit-exceeded");
      return new Response(null, { status: 201 });
    };
    await user.click(screen.getByRole("button", { name: "Crear una cuenta nueva" }));
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Contraseña"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Crear cuenta" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Demasiados intentos");
    expect(screen.getByRole("status").textContent).toContain("Tu cuenta ya está creada");
    expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("ana@example.com");
    expect(screen.getByLabelText<HTMLInputElement>("Contraseña").value).toBe("correct horse");

    await user.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText(/Todavía no tienes tareas/)).toBeTruthy();
    expect(api.requests.filter((request) => request.includes("/auth/"))).toEqual([
      "POST /api/v1/auth/register",
      "POST /api/v1/auth/login",
      "POST /api/v1/auth/login",
    ]);
  });
});
