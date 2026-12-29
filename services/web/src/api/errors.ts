/**
 * The only error the UI has to know about. `code` is the last part of the problem type sent by the
 * API, or one of the two that originate here.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly correlationId: string | undefined;

  constructor(code: string, options: { correlationId?: string | undefined; cause?: unknown } = {}) {
    super(code, { cause: options.cause });
    this.name = "ApiError";
    this.code = code;
    this.correlationId = options.correlationId;
  }
}

export const NETWORK_ERROR = "network-error";
export const UNEXPECTED_RESPONSE = "unexpected-response";

const PROBLEM_TYPE = /^urn:taskflow:problem:([a-z-]+)$/;

/** Not every failure comes from the API: with it down, Nginx answers with an HTML page. */
export async function toApiError(response: Response): Promise<ApiError> {
  const problem: unknown = await response.json().catch(() => null);
  if (typeof problem === "object" && problem !== null && "type" in problem) {
    const code = PROBLEM_TYPE.exec(String(problem.type))?.[1];
    const correlationId = "correlationId" in problem ? String(problem.correlationId) : undefined;
    if (code) return new ApiError(code, { correlationId });
  }
  return new ApiError(UNEXPECTED_RESPONSE);
}
