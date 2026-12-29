import type { ApiClient } from "../../api/client";
import type { TaskStatus } from "../../api/types";
import { ErrorNotice } from "../../components/ErrorNotice";
import { STATUS_LABELS } from "./labels";
import { TaskForm } from "./TaskForm";
import { TaskItem } from "./TaskItem";
import { useTasks } from "./useTasks";

export function TasksPanel({ api }: { api: ApiClient }) {
  const { state, filter, filterBy, goTo, retry, refresh } = useTasks(api);

  return (
    <section aria-labelledby="tasks-title" className="stack">
      <TaskForm api={api} onCreated={refresh} />
      <div className="toolbar">
        <h2 id="tasks-title">Tus tareas</h2>
        <label className="inline">
          Estado
          <select
            value={filter ?? ""}
            onChange={(event) => filterBy((event.target.value || undefined) as TaskStatus)}
          >
            <option value="">Todas</option>
            {Object.entries(STATUS_LABELS).map(([status, label]) => (
              <option key={status} value={status}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {state.status === "loading" && <p role="status">Cargando tareas…</p>}
      {state.status === "error" && <ErrorNotice error={state.error} onRetry={retry} />}
      {state.status === "ready" && state.page.items.length === 0 && (
        <p className="empty">
          {filter
            ? "No tienes tareas en este estado."
            : "Todavía no tienes tareas. Agrega la primera arriba."}
        </p>
      )}
      {state.status === "ready" && state.page.items.length > 0 && (
        <>
          <ul className="stack">
            {state.page.items.map((task) => (
              <TaskItem key={task.id} api={api} task={task} onChanged={refresh} />
            ))}
          </ul>
          <Pagination {...state.page} onGoTo={goTo} />
        </>
      )}
    </section>
  );
}

interface PaginationProps {
  total: number;
  limit: number;
  offset: number;
  onGoTo: (offset: number) => void;
}

function Pagination({ total, limit, offset, onGoTo }: PaginationProps) {
  if (total <= limit) return null;
  return (
    <nav aria-label="Páginas" className="toolbar">
      <button type="button" disabled={offset === 0} onClick={() => onGoTo(offset - limit)}>
        Anterior
      </button>
      <span>
        {offset + 1}–{Math.min(offset + limit, total)} de {total}
      </span>
      <button
        type="button"
        disabled={offset + limit >= total}
        onClick={() => onGoTo(offset + limit)}
      >
        Siguiente
      </button>
    </nav>
  );
}
