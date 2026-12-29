import type { ReportDocument, ReportFormat, ReportGateway } from "../ports.js";
import type { RequestContext } from "../request-context.js";

export class GetTaskReport {
  constructor(private readonly reports: ReportGateway) {}

  execute(
    format: ReportFormat,
    { userId, correlationId }: RequestContext,
  ): Promise<ReportDocument> {
    return this.reports.fetchTaskReport({ userId, format }, correlationId);
  }
}
