import { useState } from "react";
import { ApiError, UNEXPECTED_RESPONSE } from "./api/errors";

export function asApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(UNEXPECTED_RESPONSE, { cause: error });
}

/** State of something the user triggers: a form or a button. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(asApiError(failure));
    } finally {
      setPending(false);
    }
  };

  return { pending, error, run };
}
