import type { AccessToken } from "./api/types";

const KEY = "taskflow.session";

interface Session {
  accessToken: string;
  expiresAt: number;
}

/**
 * The token lives in sessionStorage: it survives a reload and disappears with the tab. A script
 * injected in the page could read it, which is why the page is served with a strict CSP and the
 * token is short-lived. The README covers the alternative, an HttpOnly cookie.
 */
export const session = {
  start({ accessToken, expiresIn }: AccessToken): void {
    const value: Session = { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
    sessionStorage.setItem(KEY, JSON.stringify(value));
  },

  token(): string | undefined {
    const stored = sessionStorage.getItem(KEY);
    if (!stored) return undefined;
    const { accessToken, expiresAt } = JSON.parse(stored) as Session;
    return Date.now() < expiresAt ? accessToken : undefined;
  },

  end(): void {
    sessionStorage.removeItem(KEY);
  },
};
