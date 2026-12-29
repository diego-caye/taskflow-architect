import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "../src/api/client";

function setUp(respond: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  vi.stubGlobal("fetch", fetchMock);
  const onSessionExpired = vi.fn();
  const api = createApiClient({ getToken: () => "the-token", onSessionExpired });
  return { api, fetchMock, onSessionExpired };
}

const problem = (status: number, code: string) =>
  new Response(JSON.stringify({ type: `urn:taskflow:problem:${code}`, correlationId: "req-7" }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });

describe("API client", () => {
  it("sends the token and only the filters in use", async () => {
    const { api, fetchMock } = setUp(() => Response.json({ items: [], total: 0 }));
    await api.listTasks({ limit: 10, offset: 0 });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/v1/tasks?limit=10&offset=0");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer the-token");
  });

  it("does not announce a body that it does not send", async () => {
    const { api, fetchMock } = setUp(() => new Response(null, { status: 204 }));
    await api.deleteTask("task-1");

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.has("content-type")).toBe(false);
  });

  it.each<[string, () => Response | Promise<Response>, string]>([
    ["a problem document", () => problem(409, "version-conflict"), "version-conflict"],
    [
      "the HTML error page of the proxy",
      () => new Response("<html>502</html>", { status: 502 }),
      "unexpected-response",
    ],
    ["a dropped connection", () => Promise.reject(new TypeError("Failed")), "network-error"],
    ["a truncated answer", () => new Response("{", { status: 200 }), "network-error"],
  ])("turns %s into the same kind of error", async (_case, respond, code) => {
    const { api } = setUp(respond);
    await expect(api.getReport()).rejects.toMatchObject({ name: "ApiError", code });
  });

  it("announces an expired session, but not a wrong password", async () => {
    const expired = setUp(() => problem(401, "unauthorized"));
    await expect(expired.api.getReport()).rejects.toMatchObject({ code: "unauthorized" });
    expect(expired.onSessionExpired).toHaveBeenCalledOnce();

    const wrongPassword = setUp(() => problem(401, "invalid-credentials"));
    await expect(
      wrongPassword.api.login({ email: "ana@example.com", password: "nope" }),
    ).rejects.toMatchObject({ code: "invalid-credentials" });
    expect(wrongPassword.onSessionExpired).not.toHaveBeenCalled();
  });
});
