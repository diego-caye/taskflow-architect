// End-to-end check against a running stack, through the same entry point as the browser:
//   docker compose run --rm smoke
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const baseUrl = process.env.BASE_URL ?? "http://localhost:8080";
const REPORT_TIMEOUT_MS = 20_000;
const credentials = { email: `smoke-${randomUUID()}@example.com`, password: randomUUID() };
let token;

async function call(method, path, body, expectedStatus = 200) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(body && { "content-type": "application/json" }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(response.status, expectedStatus, `${method} ${path}: ${response.status} ${text}`);
  return response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
}

async function step(name, action) {
  const startedAt = Date.now();
  const result = await action();
  console.log(`ok - ${name} (${Date.now() - startedAt} ms)`);
  return result;
}

/** The report is eventually consistent, so it is polled instead of read once. */
async function reportMatching(expected) {
  const deadline = Date.now() + REPORT_TIMEOUT_MS;
  let report;
  while (Date.now() < deadline) {
    report = await call("GET", "/reports/tasks");
    if (Object.entries(expected).every(([status, n]) => report.byStatus[status] === n)) {
      return report;
    }
    await sleep(250);
  }
  assert.fail(`The report never matched ${JSON.stringify(expected)}: ${JSON.stringify(report)}`);
}

await step("the web app is served", async () => {
  const response = await fetch(baseUrl);
  assert.match(await response.text(), /<div id="root">/);
});
await step("register", () => call("POST", "/auth/register", credentials, 201));
token = (await step("login", () => call("POST", "/auth/login", credentials))).accessToken;

const [first, second] = await step("create two tasks", async () => [
  await call("POST", "/tasks", { title: "Complete me" }, 201),
  await call("POST", "/tasks", { title: "Delete me" }, 201),
]);
await step("complete one", () =>
  call("PATCH", `/tasks/${first.id}/status`, { status: "completed" }),
);
await step("a completed task cannot be reopened", () =>
  call("PATCH", `/tasks/${first.id}/status`, { status: "pending" }, 409),
);
await step("the report reflects both", async () => {
  const report = await reportMatching({ pending: 1, completed: 1 });
  assert.equal(report.completionRate, 0.5);
  assert.ok(report.averageResolutionSeconds >= 0);
});
await step("delete the other", () => call("DELETE", `/tasks/${second.id}`, undefined, 204));
await step("the report forgets the deleted task", () =>
  reportMatching({ pending: 0, completed: 1 }),
);
await step("the CSV has the same numbers", async () => {
  const [header, row] = (await call("GET", "/reports/tasks?format=csv")).trim().split("\r\n");
  assert.ok(header.startsWith("generatedAt,total,pending,inProgress,completed"));
  assert.equal(row.split(",").slice(1, 5).join(","), "1,0,0,1");
});
console.log("smoke test passed");
