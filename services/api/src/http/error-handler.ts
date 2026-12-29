import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ErrorCode } from "../application/errors.js";
import { DomainError } from "../domain/errors.js";

type ProblemCode =
  | ErrorCode
  | "route-not-found"
  | "payload-too-large"
  | "unsupported-media-type"
  | "rate-limit-exceeded"
  | "internal-error";

// Typed as a full Record: a new error code does not compile until it has an HTTP translation.
const PROBLEMS: Record<ProblemCode, { status: number; title: string }> = {
  "validation-error": { status: 400, title: "Invalid request" },
  "invalid-credentials": { status: 401, title: "Invalid credentials" },
  unauthorized: { status: 401, title: "Authentication required" },
  "task-not-found": { status: 404, title: "Task not found" },
  "route-not-found": { status: 404, title: "Route not found" },
  "invalid-status-transition": { status: 409, title: "Invalid status transition" },
  "version-conflict": { status: 409, title: "Conflicting change" },
  "email-already-registered": { status: 409, title: "Email already registered" },
  "payload-too-large": { status: 413, title: "Payload too large" },
  "unsupported-media-type": { status: 415, title: "Unsupported media type" },
  "rate-limit-exceeded": { status: 429, title: "Too many requests" },
  "internal-error": { status: 500, title: "Internal error" },
  "report-unavailable": { status: 503, title: "Report unavailable" },
};

const CODE_BY_FRAMEWORK_STATUS: Record<number, ProblemCode> = {
  400: "validation-error",
  413: "payload-too-large",
  415: "unsupported-media-type",
  429: "rate-limit-exceeded",
};

interface ProblemDetails {
  detail?: string | undefined;
  errors?: { field: string; message: string }[] | undefined;
}

function isProblemCode(code: string): code is ProblemCode {
  return Object.hasOwn(PROBLEMS, code);
}

function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  code: ProblemCode,
  { detail, errors }: ProblemDetails = {},
): FastifyReply {
  const { status, title } = PROBLEMS[code];
  if (code === "unauthorized") reply.header("www-authenticate", "Bearer");
  return reply
    .code(status)
    .type("application/problem+json")
    .send({
      type: `urn:taskflow:problem:${code}`,
      title,
      status,
      detail,
      instance: request.url.split("?")[0],
      correlationId: request.id,
      errors,
    });
}

function fieldErrors({ validation }: FastifyError): ProblemDetails["errors"] {
  return validation?.map(({ instancePath, params, message }) => {
    const missing = params["missingProperty"] ?? params["additionalProperty"];
    const path = [...instancePath.split("/").slice(1), ...(missing ? [missing as string] : [])];
    return { field: path.join("."), message: message ?? "is invalid" };
  });
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => sendProblem(request, reply, "route-not-found"));

  app.setErrorHandler<FastifyError | DomainError>((error, request, reply) => {
    if (error instanceof DomainError && isProblemCode(error.code)) {
      if (error.cause) request.log.warn({ err: error }, "dependency failed");
      return sendProblem(request, reply, error.code, { detail: error.message });
    }

    const status = "statusCode" in error ? (error.statusCode ?? 500) : 500;
    const code = CODE_BY_FRAMEWORK_STATUS[status];
    if (code) {
      return sendProblem(request, reply, code, {
        detail: error.message,
        errors: "validation" in error ? fieldErrors(error) : undefined,
      });
    }

    // Unexpected: the client only gets the correlation id, the details stay in the logs.
    request.log.error({ err: error }, "unhandled error");
    return sendProblem(request, reply, "internal-error");
  });
}
