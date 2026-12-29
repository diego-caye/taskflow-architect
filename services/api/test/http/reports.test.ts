import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ReportUnavailableError } from "../../src/application/errors.js";
import type { ReportGateway } from "../../src/application/ports.js";
import { HttpReportGateway } from "../../src/infrastructure/reports/http-report-gateway.js";
import { buildTestApp, problemOf } from "../support/test-app.js";

describe("GET /reports/tasks", () => {
  const requested: unknown[] = [];
  const reports: ReportGateway = {
    fetchTaskReport: (query) => {
      requested.push(query);
      return Promise.resolve(
        query.format === "csv"
          ? { contentType: "text/csv; charset=utf-8", body: Buffer.from("total\r\n3\r\n") }
          : { contentType: "application/json", body: Buffer.from('{"total":3}') },
      );
    },
  };

  it("asks for the user in the token and returns the document as it comes", async () => {
    const { app, signIn } = await buildTestApp({ reports });
    const { userId, headers } = await signIn("ana@example.com");
    const response = await app.inject({ url: "/api/v1/reports/tasks", headers });

    expect(response.json()).toEqual({ total: 3 });
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(requested.at(-1)).toEqual({ userId, format: "json" });
  });

  it("offers the CSV as a download", async () => {
    const { app, signIn } = await buildTestApp({ reports });
    const { headers } = await signIn("ana@example.com");
    const response = await app.inject({ url: "/api/v1/reports/tasks?format=csv", headers });

    expect(response.body).toBe("total\r\n3\r\n");
    expect(response.headers["content-type"]).toMatch(/^text\/csv/);
    expect(response.headers["content-disposition"]).toContain("task-report.csv");
  });

  it.each(["format=xml", "userId=00000000-0000-4000-8000-000000000000"])(
    "rejects ?%s",
    async (query) => {
      const { app, signIn } = await buildTestApp({ reports });
      const { headers } = await signIn("ana@example.com");
      const response = await app.inject({ url: `/api/v1/reports/tasks?${query}`, headers });
      expect(problemOf(response).status).toBe(400);
    },
  );

  it("answers 503 when the worker cannot produce it", async () => {
    const failing: ReportGateway = {
      fetchTaskReport: () =>
        Promise.reject(new ReportUnavailableError({ cause: new Error("ECONNREFUSED 10.0.0.7") })),
    };
    const { app, signIn } = await buildTestApp({ reports: failing });
    const { headers } = await signIn("ana@example.com");
    const response = await app.inject({ url: "/api/v1/reports/tasks", headers });

    expect(problemOf(response)).toMatchObject({
      type: "urn:taskflow:problem:report-unavailable",
      status: 503,
    });
    expect(response.body).not.toContain("10.0.0.7");
  });
});

describe("HttpReportGateway", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  const gatewayTo = async (worker: RequestListener) => {
    server = createServer(worker);
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return new HttpReportGateway({
      url: `http://127.0.0.1:${port}`,
      token: "service-token",
      timeoutMs: 200,
    });
  };
  const query = { userId: "user-1", format: "csv" } as const;

  it("identifies itself with the service token and forwards the correlation id", async () => {
    const gateway = await gatewayTo((request, response) => {
      const { authorization, "x-correlation-id": correlationId } = request.headers;
      response.setHeader("content-type", "text/csv");
      response.end([request.url, authorization, correlationId].join("|"));
    });

    const { contentType, body } = await gateway.fetchTaskReport(query, "trace-42");
    expect(contentType).toBe("text/csv");
    expect(new TextDecoder().decode(body)).toBe(
      "/internal/reports/tasks?userId=user-1&format=csv|Bearer service-token|trace-42",
    );
  });

  it("keeps binary documents intact", async () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00]);
    const gateway = await gatewayTo((_request, response) => response.end(bytes));
    const { app, signIn } = await buildTestApp({ reports: gateway });
    const { headers } = await signIn("ana@example.com");

    const response = await app.inject({ url: "/api/v1/reports/tasks?format=csv", headers });
    expect(response.rawPayload.equals(bytes)).toBe(true);
  });

  it.each<[string, RequestListener]>([
    ["fails", (_request, response) => response.writeHead(500).end()],
    ["rejects the service token", (_request, response) => response.writeHead(401).end()],
    ["does not answer in time", () => undefined],
  ])("reports itself unavailable when the worker %s", async (_case, worker) => {
    const gateway = await gatewayTo(worker);
    await expect(gateway.fetchTaskReport(query, "trace-42")).rejects.toThrow(
      ReportUnavailableError,
    );
  });
});
