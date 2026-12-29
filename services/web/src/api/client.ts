import { ApiError, NETWORK_ERROR, toApiError } from "./errors";
import type {
  AccessToken,
  Credentials,
  Task,
  TaskPage,
  TaskQuery,
  TaskReport,
  TaskStatus,
} from "./types";

const BASE_URL = "/api/v1";
const TIMEOUT_MS = 10_000;

interface ClientOptions {
  getToken: () => string | undefined;
  /** Called when the API stops accepting the token, whatever the request was. */
  onSessionExpired: () => void;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal | undefined;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient({ getToken, onSessionExpired }: ClientOptions) {
  async function request<T>(
    path: string,
    read: (response: Response) => Promise<T>,
    { method = "GET", body, signal }: RequestOptions = {},
  ): Promise<T> {
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (body !== undefined) headers.set("content-type", "application/json");
    const timeout = AbortSignal.timeout(TIMEOUT_MS);

    try {
      const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) throw await toApiError(response);
      return await read(response);
    } catch (error) {
      if (!(error instanceof ApiError)) throw new ApiError(NETWORK_ERROR, { cause: error });
      if (error.code === "unauthorized") onSessionExpired();
      throw error;
    }
  }

  const json = <T>(response: Response) => response.json() as Promise<T>;
  const nothing = () => Promise.resolve();

  return {
    register: (credentials: Credentials) =>
      request("/auth/register", nothing, { method: "POST", body: credentials }),

    login: (credentials: Credentials) =>
      request("/auth/login", json<AccessToken>, { method: "POST", body: credentials }),

    listTasks: ({ status, limit, offset }: TaskQuery, signal?: AbortSignal) => {
      const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (status) query.set("status", status);
      return request(`/tasks?${query}`, json<TaskPage>, { signal });
    },

    createTask: (task: { title: string; description?: string }) =>
      request("/tasks", json<Task>, { method: "POST", body: task }),

    changeTaskStatus: (id: string, status: TaskStatus) =>
      request(`/tasks/${id}/status`, json<Task>, { method: "PATCH", body: { status } }),

    deleteTask: (id: string) => request(`/tasks/${id}`, nothing, { method: "DELETE" }),

    getReport: () => request("/reports/tasks?format=json", json<TaskReport>),

    getReportCsv: () => request("/reports/tasks?format=csv", (response) => response.blob()),
  };
}
