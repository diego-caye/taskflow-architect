import type { FormEvent } from "react";
import type { ApiClient } from "../../api/client";
import { ErrorNotice } from "../../components/ErrorNotice";
import { useAction } from "../../useAction";

export function TaskForm({ api, onCreated }: { api: ApiClient; onCreated: () => void }) {
  const { pending, error, run } = useAction();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const description = (data.get("description") as string).trim();
    void run(async () => {
      await api.createTask({
        title: data.get("title") as string,
        ...(description && { description }),
      });
      form.reset();
      onCreated();
    });
  };

  return (
    <form onSubmit={submit} className="card stack" aria-label="Nueva tarea">
      <label>
        Título
        <input name="title" maxLength={200} pattern=".*\S.*" title="Escribe un título" required />
      </label>
      <label>
        Descripción (opcional)
        <textarea name="description" rows={2} maxLength={2000} />
      </label>
      <ErrorNotice error={error} />
      <button type="submit" className="primary" disabled={pending}>
        Agregar tarea
      </button>
    </form>
  );
}
