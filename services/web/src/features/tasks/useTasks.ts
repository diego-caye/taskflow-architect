import { useEffect, useState } from "react";
import type { ApiClient } from "../../api/client";
import type { ApiError } from "../../api/errors";
import type { TaskPage, TaskStatus } from "../../api/types";
import { asApiError } from "../../useAction";

const PAGE_SIZE = 10;

type TasksState =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; page: TaskPage };

interface View {
  filter: TaskStatus | undefined;
  offset: number;
}

export function useTasks(api: ApiClient) {
  const [view, setView] = useState<View>({ filter: undefined, offset: 0 });
  const [state, setState] = useState<TasksState>({ status: "loading" });

  useEffect(() => {
    // Aborting the previous request keeps a slow answer from replacing a newer one.
    const controller = new AbortController();
    const { filter, offset } = view;
    api.listTasks({ status: filter, limit: PAGE_SIZE, offset }, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        const pastTheEnd = page.items.length === 0 && offset > 0;
        if (pastTheEnd) setView({ filter, offset: Math.max(0, offset - PAGE_SIZE) });
        else setState({ status: "ready", page });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", error: asApiError(error) });
      },
    );
    return () => controller.abort();
  }, [api, view]);

  const show = (next: View) => {
    setState({ status: "loading" });
    setView(next);
  };

  return {
    state,
    filter: view.filter,
    filterBy: (filter: TaskStatus | undefined) => show({ filter, offset: 0 }),
    goTo: (offset: number) => show({ ...view, offset }),
    retry: () => show({ ...view }),
    /**
     * Reloads in place, without going back to the loading state. It starts from the current view:
     * the user may have changed the filter while the action that calls this was in progress.
     */
    refresh: () => setView((current) => ({ ...current })),
  };
}
