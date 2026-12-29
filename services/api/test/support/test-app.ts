import { randomBytes } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { pino } from "pino";
import { LoginUser } from "../../src/application/auth/login-user.js";
import { RegisterUser } from "../../src/application/auth/register-user.js";
import type { ReportGateway, TaskRepository } from "../../src/application/ports.js";
import { GetTaskReport } from "../../src/application/reports/get-task-report.js";
import { ChangeTaskStatus } from "../../src/application/tasks/change-task-status.js";
import { CreateTask } from "../../src/application/tasks/create-task.js";
import { DeleteTask } from "../../src/application/tasks/delete-task.js";
import { GetTask } from "../../src/application/tasks/get-task.js";
import { ListTasks } from "../../src/application/tasks/list-tasks.js";
import { buildApp, type AppOptions } from "../../src/http/app.js";
import { JwtTokenService } from "../../src/infrastructure/security/jwt-token-service.js";
import {
  FakePasswordHasher,
  InMemoryTaskRepository,
  InMemoryUserRepository,
  ManualClock,
} from "./fakes.js";

export const jwtSecret = randomBytes(32).toString("hex");

interface TestAppOverrides extends Partial<AppOptions> {
  reports?: ReportGateway;
  tasks?: TaskRepository;
  isDatabaseUp?: () => Promise<boolean>;
}

/** The real HTTP layer and use cases, with in-memory adapters behind the ports. */
export async function buildTestApp(overrides: TestAppOverrides = {}) {
  const inMemoryTasks = new InMemoryTaskRepository();
  const tasks = overrides.tasks ?? inMemoryTasks;
  const users = new InMemoryUserRepository();
  const hasher = new FakePasswordHasher();
  const clock = new ManualClock();
  const tokens = new JwtTokenService({ secret: jwtSecret, ttlSeconds: 1800 });
  const reports: ReportGateway = overrides.reports ?? {
    fetchTaskReport: () => Promise.reject(new Error("not expected in this test")),
  };

  const app = await buildApp(
    {
      registerUser: new RegisterUser(users, hasher, clock),
      loginUser: new LoginUser(users, hasher, tokens),
      createTask: new CreateTask(tasks, clock),
      getTask: new GetTask(tasks),
      listTasks: new ListTasks(tasks),
      changeTaskStatus: new ChangeTaskStatus(tasks, clock),
      deleteTask: new DeleteTask(tasks, clock),
      getTaskReport: new GetTaskReport(reports),
      tokens,
      health: {
        isDatabaseUp: overrides.isDatabaseUp ?? (() => Promise.resolve(true)),
        isMessageBrokerUp: () => false,
      },
      logger: pino({ level: "silent" }),
    },
    {
      docsEnabled: overrides.docsEnabled ?? false,
      trustedProxyHops: overrides.trustedProxyHops ?? 0,
      authRateLimitPerMinute: overrides.authRateLimitPerMinute ?? 1000,
    },
  );

  /** Registers a user, logs in and returns the header that authenticates its requests. */
  const signIn = async (email: string) => {
    const payload = { email, password: "correct horse" };
    const registered = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload,
    });
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload });
    return {
      userId: registered.json<{ id: string }>().id,
      headers: { authorization: `Bearer ${login.json<{ accessToken: string }>().accessToken}` },
    };
  };

  return { app, signIn, clock, events: inMemoryTasks.events };
}

export interface Problem {
  type: string;
  status: number;
  detail?: string;
  correlationId: string;
  errors?: { field: string; message: string }[];
}

export function problemOf(response: LightMyRequestResponse): Problem {
  if (!response.headers["content-type"]?.startsWith("application/problem+json")) {
    throw new Error(`Not a problem document: ${response.statusCode} ${response.body}`);
  }
  return response.json<Problem>();
}
