import { loadDatabaseConfig } from "./infrastructure/config.js";
import { createLogger } from "./infrastructure/logger.js";
import { createPool } from "./infrastructure/persistence/database.js";
import { PostgresTaskRepository } from "./infrastructure/persistence/postgres-task-repository.js";

// One-off command to rebuild the data of a consumer. The README explains when to use it.
const logger = createLogger("info");
const pool = createPool(loadDatabaseConfig(process.env), logger);

try {
  const correlationId = `republish-${crypto.randomUUID()}`;
  const events = await new PostgresTaskRepository(pool).republishAll(correlationId);
  logger.info({ events, correlationId }, "events queued, the API will publish them");
} finally {
  await pool.end();
}
