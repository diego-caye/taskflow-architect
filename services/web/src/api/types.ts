export type TaskStatus = "pending" | "in_progress" | "completed";

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface TaskPage {
  items: Task[];
  total: number;
  limit: number;
  offset: number;
}

export interface TaskQuery {
  status?: TaskStatus | undefined;
  limit: number;
  offset: number;
}

export interface TaskReport {
  generatedAt: string;
  total: number;
  byStatus: { pending: number; inProgress: number; completed: number };
  completionRate: number | null;
  averageResolutionSeconds: number | null;
}

export interface Credentials {
  email: string;
  password: string;
}

export interface AccessToken {
  accessToken: string;
  expiresIn: number;
}
