import { ApiError, NETWORK_ERROR } from "./api/errors";

const MESSAGES: Record<string, string> = {
  [NETWORK_ERROR]: "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
  "validation-error": "Hay datos que no son válidos. Revísalos e inténtalo de nuevo.",
  "invalid-credentials": "El email o la contraseña no son correctos.",
  "email-already-registered": "Ya existe una cuenta con este email.",
  "rate-limit-exceeded": "Demasiados intentos. Espera un minuto antes de volver a probar.",
  "task-not-found": "La tarea ya no existe.",
  "invalid-status-transition": "La tarea ya cambió de estado. Actualizamos la lista.",
  "version-conflict": "Alguien modificó la tarea al mismo tiempo. Actualizamos la lista.",
  "report-unavailable":
    "El reporte no está disponible en este momento. Inténtalo en unos segundos.",
};

export function messageFor(error: ApiError): string {
  const message = MESSAGES[error.code];
  if (message) return message;
  const reference = error.correlationId ? ` Referencia: ${error.correlationId}` : "";
  return `Algo salió mal de nuestro lado. Inténtalo de nuevo.${reference}`;
}
