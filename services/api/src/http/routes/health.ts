import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { AppDependencies } from "../app.js";
import { HealthResponse } from "../schemas.js";

export function healthRoutes({
  health,
}: Pick<AppDependencies, "health">): FastifyPluginAsyncTypebox {
  // Probes run every few seconds and would bury the useful logs.
  const quiet = { logLevel: "warn" } as const;

  return async (app) => {
    app.get(
      "/health/live",
      {
        ...quiet,
        schema: { tags: ["health"], response: { 200: Type.Object({ status: Type.String() }) } },
      },
      () => ({ status: "ok" }),
    );

    app.get(
      "/health/ready",
      {
        ...quiet,
        schema: { tags: ["health"], response: { 200: HealthResponse, 503: HealthResponse } },
      },
      async (_request, reply) => {
        const databaseUp = await health.isDatabaseUp();
        return reply.code(databaseUp ? 200 : 503).send({
          status: databaseUp ? "ok" : "unavailable",
          database: databaseUp ? "up" : "down",
          // Informative only: with the broker down, events wait in the outbox and the API works.
          messageBroker: health.isMessageBrokerUp() ? "up" : "down",
        });
      },
    );
  };
}
