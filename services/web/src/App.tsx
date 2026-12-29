import { useState } from "react";
import { createApiClient } from "./api/client";
import type { AccessToken } from "./api/types";
import { AuthScreen } from "./features/auth/AuthScreen";
import { ReportPanel } from "./features/report/ReportPanel";
import { TasksPanel } from "./features/tasks/TasksPanel";
import { session } from "./session";

type Access = "signed-out" | "signed-in" | "expired";

export function App() {
  const [access, setAccess] = useState<Access>(() =>
    session.token() ? "signed-in" : "signed-out",
  );
  const leave = (next: Access) => {
    session.end();
    setAccess(next);
  };
  const [api] = useState(() =>
    createApiClient({ getToken: () => session.token(), onSessionExpired: () => leave("expired") }),
  );

  if (access !== "signed-in") {
    const enter = (token: AccessToken) => {
      session.start(token);
      setAccess("signed-in");
    };
    return <AuthScreen api={api} sessionExpired={access === "expired"} onSignedIn={enter} />;
  }

  return (
    <>
      <header>
        <h1>TaskFlow</h1>
        <button type="button" onClick={() => leave("signed-out")}>
          Salir
        </button>
      </header>
      <main className="layout">
        <TasksPanel api={api} />
        <ReportPanel api={api} />
      </main>
    </>
  );
}
