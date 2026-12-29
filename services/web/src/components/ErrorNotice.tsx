import type { ApiError } from "../api/errors";
import { messageFor } from "../messages";

interface Props {
  error: ApiError | null;
  onRetry?: () => void;
}

export function ErrorNotice({ error, onRetry }: Props) {
  if (!error) return null;
  return (
    <div role="alert" className="notice notice-error">
      <p>{messageFor(error)}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Reintentar
        </button>
      )}
    </div>
  );
}
