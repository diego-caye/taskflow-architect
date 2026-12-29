import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { AppDependencies } from "../app.js";
import { contextOf } from "../authentication.js";
import { problemResponses, ReportQuery, ReportResponse } from "../schemas.js";

export function reportRoutes({
  getTaskReport,
}: Pick<AppDependencies, "getTaskReport">): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.get(
      "/tasks",
      {
        schema: {
          tags: ["reports"],
          security: [{ bearerAuth: [] }],
          summary: "Get the metrics of your tasks",
          description: "Eventually consistent: `generatedAt` tells when it was calculated.",
          querystring: ReportQuery,
          response: {
            200: {
              description: "The report in the requested format",
              content: {
                "application/json": { schema: ReportResponse },
                // Documented as text, sent as bytes.
                "text/csv": { schema: Type.Unsafe<Uint8Array>(Type.String()) },
              },
            },
            ...problemResponses,
          },
        },
      },
      async (request, reply) => {
        const { format } = request.query;
        const report = await getTaskReport.execute(format, contextOf(request));
        if (format !== "json") {
          reply.header("content-disposition", `attachment; filename="task-report.${format}"`);
        }
        // The worker already rendered the document, so it is passed through without parsing it.
        return reply.code(200).type(report.contentType).send(report.body);
      },
    );
  };
}
