import { LoginUser } from "./application/auth/login-user.js";
import { RegisterUser } from "./application/auth/register-user.js";
import type { Clock } from "./application/ports.js";
import { GetTaskReport } from "./application/reports/get-task-report.js";
import { ChangeTaskStatus } from "./application/tasks/change-task-status.js";
import { CreateTask } from "./application/tasks/create-task.js";
import { DeleteTask } from "./application/tasks/delete-task.js";
import { GetTask } from "./application/tasks/get-task.js";
import { ListTasks } from "./application/tasks/list-tasks.js";
import { buildApp } from "./http/app.js";
import { loadConfig } from "./infrastructure/config.js";
import { createLogger } from "./infrastructure/logger.js";
import { OutboxRelay } from "./infrastructure/messaging/outbox-relay.js";
import { RabbitMqPublisher } from "./infrastructure/messaging/rabbitmq-publisher.js";
import { createPool } from "./infrastructure/persistence/database.js";
import { PostgresTaskRepository } from "./infrastructure/persistence/postgres-task-repository.js";
import { PostgresUserRepository } from "./infrastructure/persistence/postgres-user-repository.js";
import { HttpReportGateway } from "./infrastructure/reports/http-report-gateway.js";
import { Argon2PasswordHasher } from "./infrastructure/security/argon2-password-hasher.js";
import { JwtTokenService } from "./infrastructure/security/jwt-token-service.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Composition root: the only place that knows which implementation is behind each port. */
async function start(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config.logLevel);
  const clock: Clock = { now: () => new Date() };

  const pool = createPool(config.database, logger);
  const tasks = new PostgresTaskRepository(pool);
  const users = new PostgresUserRepository(pool);
  const hasher = new Argon2PasswordHasher();
  const tokens = new JwtTokenService(config.jwt);
  const publisher = new RabbitMqPublisher(config.rabbitmq, logger);
  const relay = new OutboxRelay(pool, publisher, logger);

  const app = await buildApp(
    {
      registerUser: new RegisterUser(users, hasher, clock),
      loginUser: new LoginUser(users, hasher, tokens),
      createTask: new CreateTask(tasks, clock),
      getTask: new GetTask(tasks),
      listTasks: new ListTasks(tasks),
      changeTaskStatus: new ChangeTaskStatus(tasks, clock),
      deleteTask: new DeleteTask(tasks, clock),
      getTaskReport: new GetTaskReport(new HttpReportGateway(config.worker)),
      tokens,
      health: {
        isDatabaseUp: () =>
          pool.query("SELECT 1").then(
            () => true,
            () => false,
          ),
        isMessageBrokerUp: () => publisher.connected,
      },
      logger,
    },
    config,
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    // In this order: requests in flight can still write to the outbox, and the relay still needs
    // the broker and the database.
    await app.close();
    await relay.stop();
    await publisher.close();
    await pool.end();
  };
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => void shutdown(signal));
  }

  await app.listen({ host: "0.0.0.0", port: config.port });
  relay.start();
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
