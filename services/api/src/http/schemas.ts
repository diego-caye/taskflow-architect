import { Type } from "typebox";
import { REPORT_FORMATS } from "../application/ports.js";
import {
  DESCRIPTION_MAX_LENGTH,
  TASK_STATUSES,
  TITLE_MAX_LENGTH,
  type Task,
} from "../domain/task.js";

const Timestamp = Type.String({ format: "date-time" });
const TaskStatusSchema = Type.Enum([...TASK_STATUSES]);
// PostgreSQL cannot store this character in a text column.
const WITHOUT_NUL = "^[^\\u0000]*$";

export const RegisterBody = Type.Object(
  {
    email: Type.String({ format: "email", maxLength: 254 }),
    // The upper bound keeps a huge password from becoming a cheap way to burn CPU in argon2.
    password: Type.String({ minLength: 8, maxLength: 128 }),
  },
  { additionalProperties: false },
);

// Looser than registration: a login must not explain the password rules.
export const LoginBody = Type.Object(
  {
    email: Type.String({ minLength: 1, maxLength: 254, pattern: WITHOUT_NUL }),
    password: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);

export const UserResponse = Type.Object({
  id: Type.String({ format: "uuid" }),
  email: Type.String(),
  createdAt: Timestamp,
});

export const TokenResponse = Type.Object({
  accessToken: Type.String(),
  tokenType: Type.Literal("Bearer"),
  expiresIn: Type.Integer({ description: "Seconds until the token expires" }),
});

export const TaskIdParams = Type.Object({ id: Type.String({ format: "uuid" }) });

export const CreateTaskBody = Type.Object(
  {
    title: Type.String({
      minLength: 1,
      maxLength: TITLE_MAX_LENGTH,
      // Something visible, and no NUL.
      pattern: "^[^\\u0000]*[^\\s\\u0000][^\\u0000]*$",
    }),
    // A single schema instead of a union: an invalid value gives one clear error, not one per option.
    description: Type.Optional(
      Type.Unsafe<string | null>({
        type: ["string", "null"],
        maxLength: DESCRIPTION_MAX_LENGTH,
        pattern: WITHOUT_NUL,
      }),
    ),
  },
  { additionalProperties: false },
);

export const ChangeStatusBody = Type.Object(
  { status: TaskStatusSchema },
  { additionalProperties: false },
);

export const ListTasksQuery = Type.Object(
  {
    status: Type.Optional(TaskStatusSchema),
    limit: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
    offset: Type.Integer({ minimum: 0, maximum: 1_000_000, default: 0 }),
  },
  { additionalProperties: false },
);

export const TaskResponse = Type.Object({
  id: Type.String({ format: "uuid" }),
  title: Type.String(),
  description: Type.Union([Type.String(), Type.Null()]),
  status: TaskStatusSchema,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  completedAt: Type.Union([Timestamp, Type.Null()]),
});

export const TaskPageResponse = Type.Object({
  items: Type.Array(TaskResponse),
  total: Type.Integer(),
  limit: Type.Integer(),
  offset: Type.Integer(),
});

export const ReportQuery = Type.Object(
  { format: Type.Enum([...REPORT_FORMATS], { default: "json" }) },
  { additionalProperties: false },
);

export const ReportResponse = Type.Object({
  generatedAt: Timestamp,
  total: Type.Integer(),
  byStatus: Type.Object({
    pending: Type.Integer(),
    inProgress: Type.Integer(),
    completed: Type.Integer(),
  }),
  completionRate: Type.Union([Type.Number(), Type.Null()]),
  averageResolutionSeconds: Type.Union([Type.Number(), Type.Null()]),
});

export const HealthResponse = Type.Object({
  status: Type.Enum(["ok", "unavailable"]),
  database: Type.Enum(["up", "down"]),
  messageBroker: Type.Enum(["up", "down"]),
});

export const ProblemResponse = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Integer(),
  detail: Type.Optional(Type.String()),
  instance: Type.String(),
  correlationId: Type.String(),
  errors: Type.Optional(Type.Array(Type.Object({ field: Type.String(), message: Type.String() }))),
});

const problem = { content: { "application/problem+json": { schema: ProblemResponse } } };

/** Error responses shared by every route, for the OpenAPI document. */
export const problemResponses = {
  "4xx": { description: "The request cannot be fulfilled", ...problem },
  "5xx": { description: "The service failed", ...problem },
};

export function toTaskResponse(task: Task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    completedAt: task.completedAt?.toISOString() ?? null,
  };
}
