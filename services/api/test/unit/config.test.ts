import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/infrastructure/config.js";

const secret = "s".repeat(64);
const validEnv = {
  DB_HOST: "postgres",
  DB_NAME: "taskflow_api",
  DB_USER: "taskflow_api",
  DB_PASSWORD: secret,
  RABBITMQ_HOST: "rabbitmq",
  RABBITMQ_USER: "taskflow",
  RABBITMQ_PASSWORD: secret,
  JWT_SECRET: secret,
  WORKER_URL: "http://worker:8000",
  WORKER_TOKEN: secret,
};

describe("loadConfig", () => {
  it("reads secrets from files", () => {
    const file = join(mkdtempSync(join(tmpdir(), "config-")), "jwt_secret");
    writeFileSync(file, `${"f".repeat(64)}\n`);

    const config = loadConfig({ ...validEnv, JWT_SECRET: undefined, JWT_SECRET_FILE: file });
    expect(config.jwt.secret).toBe("f".repeat(64));
  });

  it("reports every problem at once, without printing secret values", () => {
    const load = () =>
      loadConfig({
        ...validEnv,
        DB_HOST: undefined,
        PORT: "http",
        JWT_SECRET: "too-short",
        WORKER_TOKEN: undefined,
        WORKER_TOKEN_FILE: "/does/not/exist",
      });

    expect(load).toThrow(/DB_HOST[^]*JWT_SECRET[^]*WORKER_TOKEN_FILE/);
    expect(load).toThrow(/PORT must be an integer/);
    expect(load).not.toThrow(/too-short/);
  });
});
