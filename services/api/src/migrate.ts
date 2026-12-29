import { loadDatabaseConfig } from "./infrastructure/config.js";
import { createLogger } from "./infrastructure/logger.js";
import { migrate } from "./infrastructure/persistence/migrations.js";

const logger = createLogger("info");

try {
  await migrate(loadDatabaseConfig(process.env), (message) => logger.info(message));
  logger.info("migrations applied");
} catch (error) {
  logger.fatal({ err: error }, "migrations failed");
  process.exit(1);
}
