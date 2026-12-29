import { ReportUnavailableError } from "../../application/errors.js";
import type { ReportDocument, ReportFormat, ReportGateway } from "../../application/ports.js";
import type { Config } from "../config.js";

export class HttpReportGateway implements ReportGateway {
  constructor(private readonly config: Config["worker"]) {}

  async fetchTaskReport(
    { userId, format }: { userId: string; format: ReportFormat },
    correlationId: string,
  ): Promise<ReportDocument> {
    const url = new URL("/internal/reports/tasks", this.config.url);
    url.search = new URLSearchParams({ userId, format }).toString();

    try {
      const response = await fetch(url, {
        headers: {
          authorization: `Bearer ${this.config.token}`,
          "x-correlation-id": correlationId,
        },
        redirect: "error",
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      if (!response.ok) throw new Error(`The worker answered ${response.status}`);
      return {
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        body: await response.bytes(),
      };
    } catch (error) {
      throw new ReportUnavailableError({ cause: error });
    }
  }
}
