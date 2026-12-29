import type { ApiClient } from "../../api/client";
import { ApiError, NETWORK_ERROR } from "../../api/errors";
import type { Task, TaskStatus } from "../../api/types";
import { ErrorNotice } from "../../components/ErrorNotice";
import { formatDate } from "../../format";
import { useAction } from "../../useAction";
import { STATUS_LABELS } from "./labels";

// Only decides which buttons to show. The API enforces the transitions.
const ACTIONS: Record<TaskStatus, { label: string; next: TaskStatus }[]> = {
  pending: [
    { label: "Iniciar", next: "in_progress" },
    { label: "Completar", next: "completed" },
  ],
  in_progress: [{ label: "Completar", next: "completed" }],
  completed: [],
};

interface Props {
  api: ApiClient;
  task: Task;
  onChanged: () => void;
}

export function TaskItem({ api, task, onChanged }: Props) {
  const { pending, error, run } = useAction();

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      try {
        await action();
      } catch (failure) {
        // A rejected change means that this list is outdated, unless nothing reached the API.
        const offline = failure instanceof ApiError && failure.code === NETWORK_ERROR;
        if (!offline) onChanged();
        throw failure;
      }
      onChanged();
    });

  const remove = () => {
    if (window.confirm(`¿Eliminar "${task.title}"?`)) void change(() => api.deleteTask(task.id));
  };

  return (
    <li className="card task" aria-busy={pending}>
      <div className="task-text">
        <h3>{task.title}</h3>
        {task.description && <p>{task.description}</p>}
        <p className="hint">
          <span className={`status status-${task.status}`}>{STATUS_LABELS[task.status]}</span>
          {task.completedAt
            ? ` el ${formatDate(task.completedAt)}`
            : ` · creada el ${formatDate(task.createdAt)}`}
        </p>
      </div>
      <div className="actions">
        {ACTIONS[task.status].map(({ label, next }) => (
          <button
            key={next}
            type="button"
            disabled={pending}
            aria-label={`${label}: ${task.title}`}
            onClick={() => void change(() => api.changeTaskStatus(task.id, next))}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="danger"
          disabled={pending}
          aria-label={`Eliminar: ${task.title}`}
          onClick={remove}
        >
          Eliminar
        </button>
      </div>
      <ErrorNotice error={error} />
    </li>
  );
}
