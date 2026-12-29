import {
  DomainError,
  type InvalidStatusTransitionError,
  type InvalidTaskError,
} from "../domain/errors.js";

/** Also raised for tasks of other users, so their existence is not revealed. */
export class TaskNotFoundError extends DomainError {
  readonly code = "task-not-found";

  constructor() {
    super("The task does not exist.");
  }
}

export class VersionConflictError extends DomainError {
  readonly code = "version-conflict";

  constructor() {
    super("The task was modified by another request. Reload it and try again.");
  }
}

export class EmailAlreadyRegisteredError extends DomainError {
  readonly code = "email-already-registered";

  constructor() {
    super("There is already an account with this email.");
  }
}

export class InvalidCredentialsError extends DomainError {
  readonly code = "invalid-credentials";

  constructor() {
    super("The email or the password is incorrect.");
  }
}

export class UnauthorizedError extends DomainError {
  readonly code = "unauthorized";

  constructor() {
    super("A valid access token is required.");
  }
}

export class ReportUnavailableError extends DomainError {
  readonly code = "report-unavailable";

  constructor(options?: { cause: unknown }) {
    super("The report cannot be generated right now. Try again later.");
    this.cause = options?.cause;
  }
}

export type ErrorCode = (
  | InvalidTaskError
  | InvalidStatusTransitionError
  | TaskNotFoundError
  | VersionConflictError
  | EmailAlreadyRegisteredError
  | InvalidCredentialsError
  | UnauthorizedError
  | ReportUnavailableError
)["code"];
