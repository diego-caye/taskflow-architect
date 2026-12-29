import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import fastify, { LogController, type FastifyBaseLogger } from "fastify";
import type { LoginUser } from "../application/auth/login-user.js";
import type { RegisterUser } from "../application/auth/register-user.js";
import type { TokenService } from "../application/ports.js";
import type { GetTaskReport } from "../application/reports/get-task-report.js";
import type { ChangeTaskStatus } from "../application/tasks/change-task-status.js";
import type { CreateTask } from "../application/tasks/create-task.js";
import type { DeleteTask } from "../application/tasks/delete-task.js";
import type { GetTask } from "../application/tasks/get-task.js";
import type { ListTasks } from "../application/tasks/list-tasks.js";
import { authenticateWith } from "./authentication.js";
import { registerErrorHandling } from "./error-handler.js";
import { authRoutes } from "./routes/auth.js";
import { healthRoutes } from "./routes/health.js";
import { reportRoutes } from "./routes/reports.js";
import { taskRoutes } from "./routes/tasks.js";

const CORRELATION_HEADER = "x-correlation-id";
const CORRELATION_FORMAT = /^[\w.-]{1,128}$/;
const BODY_LIMIT_BYTES = 32 * 1024;

export interface AppDependencies {
  registerUser: RegisterUser;
  loginUser: LoginUser;
  createTask: CreateTask;
  getTask: GetTask;
  listTasks: ListTasks;
  changeTaskStatus: ChangeTaskStatus;
  deleteTask: DeleteTask;
  getTaskReport: GetTaskReport;
  tokens: TokenService;
  health: {
    isDatabaseUp(): Promise<boolean>;
    isMessageBrokerUp(): boolean;
  };
  logger: FastifyBaseLogger;
}

export interface AppOptions {
  docsEnabled: boolean;
  trustedProxyHops: number;
  authRateLimitPerMinute: number;
}

export async function buildApp(deps: AppDependencies, options: AppOptions) {
  const app = fastify({
    loggerInstance: deps.logger,
    // Hop 0 is whoever opened the connection. Beyond the trusted hops, X-Forwarded-For is just
    // client input that would let anyone dodge the rate limit.
    trustProxy: (_address, hop) => hop < options.trustedProxyHops,
    bodyLimit: BODY_LIMIT_BYTES,
    logController: new LogController({ requestIdLogLabel: "correlationId" }),
    genReqId: (request) => {
      // Client input that ends up in logs and events, so only a safe format is accepted.
      const received = request.headers[CORRELATION_HEADER];
      return typeof received === "string" && CORRELATION_FORMAT.test(received)
        ? received
        : randomUUID();
    },
    // Fastify drops unknown fields by default. Rejecting them tells the client about its typo.
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  // Fastify also parses plain text by default; this API only speaks JSON.
  app.removeContentTypeParser("text/plain");
  app.addHook("onRequest", async (request, reply) => {
    reply.header(CORRELATION_HEADER, request.id);
  });
  registerErrorHandling(app);

  await app.register(rateLimit, { global: false });
  if (options.docsEnabled) {
    await app.register(swagger, {
      openapi: {
        info: { title: "TaskFlow API", version: "1.0.0" },
        components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } },
      },
    });
    await app.register(swaggerUi, { routePrefix: "/api/docs" });
  }

  await app.register(healthRoutes(deps));
  await app.register(authRoutes(deps, options), { prefix: "/api/v1/auth" });
  await app.register(
    async (secured) => {
      secured.decorateRequest("userId", "");
      secured.addHook("onRequest", authenticateWith(deps.tokens));
      await secured.register(taskRoutes(deps), { prefix: "/tasks" });
      await secured.register(reportRoutes(deps), { prefix: "/reports" });
    },
    { prefix: "/api/v1" },
  );
  return app;
}
