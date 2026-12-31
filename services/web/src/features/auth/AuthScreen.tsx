import { useState, type FormEvent } from "react";
import type { ApiClient } from "../../api/client";
import type { AccessToken } from "../../api/types";
import { ErrorNotice } from "../../components/ErrorNotice";
import { useAction } from "../../useAction";

interface Props {
  api: ApiClient;
  sessionExpired: boolean;
  onSignedIn: (token: AccessToken) => void;
}

export function AuthScreen({ api, sessionExpired, onSignedIn }: Props) {
  const [registering, setRegistering] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const { pending, error, run } = useAction();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = {
      email: form.get("email") as string,
      password: form.get("password") as string,
    };
    void run(async () => {
      if (registering) await api.register(credentials);
      try {
        onSignedIn(await api.login(credentials));
      } catch (failure) {
        if (registering) {
          // The account already exists, so the next attempt must only log in.
          setRegistering(false);
          setAccountCreated(true);
        }
        throw failure;
      }
    });
  };

  const switchMode = () => {
    setRegistering(!registering);
    setAccountCreated(false);
  };

  return (
    <main className="auth">
      <h1>TaskFlow</h1>
      {sessionExpired && (
        <p role="status" className="notice">
          Tu sesión expiró. Vuelve a entrar para continuar.
        </p>
      )}
      {accountCreated && (
        <p role="status" className="notice">
          Tu cuenta ya está creada. Solo falta entrar.
        </p>
      )}
      <form onSubmit={submit} className="card stack">
        <h2>{registering ? "Crear cuenta" : "Entrar"}</h2>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        <label>
          Contraseña
          <input
            name="password"
            type="password"
            autoComplete={registering ? "new-password" : "current-password"}
            minLength={registering ? 8 : undefined}
            maxLength={128}
            aria-describedby={registering ? "password-hint" : undefined}
            required
          />
        </label>
        {registering && (
          <p id="password-hint" className="hint">
            Mínimo 8 caracteres.
          </p>
        )}
        <ErrorNotice error={error} />
        <button type="submit" className="primary" disabled={pending}>
          {registering ? "Crear cuenta" : "Entrar"}
        </button>
      </form>
      <button type="button" className="link" onClick={switchMode}>
        {registering ? "Ya tengo cuenta" : "Crear una cuenta nueva"}
      </button>
    </main>
  );
}
