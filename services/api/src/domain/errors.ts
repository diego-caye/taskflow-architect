export abstract class DomainError extends Error {
  /** Stable identifier exposed to API clients. */
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidTaskError extends DomainError {
  readonly code = "validation-error";
}

export class InvalidStatusTransitionError extends DomainError {
  readonly code = "invalid-status-transition";

  constructor(from: string, to: string) {
    super(`A task cannot go from "${from}" to "${to}".`);
  }
}
