# Contratos entre servicios

Todo lo que cruza la frontera de un servicio se define aquí. Los tests de la API y del worker leen los mismos ejemplos, así que un cambio incompatible rompe al menos una de las dos suites.

## 1. Eventos de tareas (API → Worker, asíncrono)

- **Esquema:** [`events/task-event.v1.schema.json`](events/task-event.v1.schema.json)
- **Ejemplos válidos:** [`events/examples/valid`](events/examples/valid), la vida completa de una misma tarea
- **Ejemplos inválidos:** [`events/examples/invalid`](events/examples/invalid), que el consumidor debe rechazar

| Evento | Cuándo se emite | `status` | `version` |
|---|---|---|---|
| `task.created` | Se crea la tarea | `pending` | 1 |
| `task.status_changed` | Pasa a `in_progress` | `in_progress` | ≥ 2 |
| `task.completed` | Pasa a `completed` | `completed` | ≥ 2 |
| `task.deleted` | Se elimina la tarea | el último conocido | ≥ 2 |

### Reglas

- **Un cambio, un evento.** Completar una tarea emite solo `task.completed`.
- **Los eventos se pueden volver a emitir.** `node dist/republish.js` en la API envía de nuevo el último de cada tarea, con otro `eventId` y la misma `version`. Sirve para reconstruir un consumidor o alimentar uno nuevo.
- **Entrega at-least-once, sin orden garantizado.** El consumidor aplica un evento solo si su `version` es mayor que la guardada. Así descarta duplicados y eventos atrasados.
- **Cada evento trae el estado completo.** Si uno intermedio falla, el siguiente corrige la proyección. El último de una tarea no tiene siguiente, así que un evento en la DLQ hay que reprocesarlo (`python -m app.redrive` en el worker).
- **El título y la descripción no se publican.** Son texto libre del usuario y ningún consumidor los necesita.
- **Evolución.** Agregar campos opcionales es compatible y el consumidor ignora los que no conoce. Quitar o reinterpretar un campo exige un nuevo `schemaVersion`, y el consumidor se despliega antes que el productor.

### Topología en RabbitMQ

| Recurso | Nombre | Quién lo declara |
|---|---|---|
| Exchange (topic, durable) | `taskflow.events` | API y worker |
| Cola (quorum), enlazada con `task.*` | `reports.task-events` | Worker |
| Exchange de mensajes fallidos | `reports.dlx` | Worker |
| Cola de mensajes fallidos | `reports.task-events.dlq` | Worker |

- La routing key es el `type` del evento.
- Propiedades AMQP: `message_id` = `eventId`, `correlation_id` = `correlationId`, `content_type` = `application/json`, mensaje persistente.
- La API publica con `mandatory`. Si todavía no existe una cola enlazada, RabbitMQ devuelve el mensaje y el evento sigue pendiente en el outbox.

| Qué falla en el worker | Respuesta | Efecto |
|---|---|---|
| El mensaje no cumple el esquema | `reject` sin reencolar | Va directo a la DLQ: reintentarlo no lo arregla |
| Su base de datos no responde | `nack` y reencolar | Espera y se reintenta sin límite: el mensaje está bien |
| Error inesperado | `reject` y reencolar | Reintentos acotados con espera creciente y después DLQ |

La espera y el límite son argumentos de la cola quorum (`x-delayed-retry-*` y `x-delivery-limit`), disponibles desde RabbitMQ 4.3.

## 2. Reporte de tareas (API → Worker, HTTP interno)

```
GET /internal/reports/tasks?userId=<uuid>&format=json|csv
Authorization: Bearer <token de servicio>
X-Correlation-Id: <id>
```

El `userId` sale del JWT que la API ya validó. El cliente no puede enviarlo.

```json
{
  "generatedAt": "2026-01-10T11:00:00.000Z",
  "total": 4,
  "byStatus": { "pending": 1, "inProgress": 1, "completed": 2 },
  "completionRate": 0.5,
  "averageResolutionSeconds": 5400
}
```

| Campo | Definición |
|---|---|
| `generatedAt` | Momento del cálculo. El reporte es eventualmente consistente. |
| `total`, `byStatus` | Tareas del usuario, sin contar las eliminadas |
| `completionRate` | `completed / total`, entre 0 y 1, con 4 decimales. `null` si no hay tareas. |
| `averageResolutionSeconds` | Promedio de `completedAt - createdAt`, con 3 decimales. `null` si no hay completadas. |

En CSV es una fila de encabezados y una de datos. Un `null` se escribe como celda vacía.

```csv
generatedAt,total,pending,inProgress,completed,completionRate,averageResolutionSeconds
2026-01-10T11:00:00.000Z,4,1,1,2,0.5,5400
```

| Respuesta del worker | Significado |
|---|---|
| 200 | Reporte en el formato pedido |
| 400 | Parámetros inválidos o formato no soportado |
| 401 | Token de servicio ausente o incorrecto |

Si el worker falla o no responde a tiempo, la API contesta 503 `report-unavailable`.

El worker expone `GET /health/live` y `GET /health/ready`. En ambos servicios, `ready` depende solo de su base de datos e informa del estado de RabbitMQ sin fallar por él.

## 3. Errores de la API pública

Formato [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) con `Content-Type: application/problem+json`. El campo `type` es `urn:taskflow:problem:<código>`.

```json
{
  "type": "urn:taskflow:problem:invalid-status-transition",
  "title": "Invalid status transition",
  "status": 409,
  "detail": "A completed task cannot change its status.",
  "instance": "/api/v1/tasks/7d0f7a52-3c1e-4b8e-9a55-0f6f5a3f1c10/status",
  "correlationId": "req-0005"
}
```

| Código | HTTP | Caso |
|---|---|---|
| `validation-error` | 400 | La entrada no cumple el esquema. Incluye `errors` con el detalle por campo. |
| `invalid-credentials` | 401 | Login fallido, sin decir si el email existe |
| `unauthorized` | 401 | JWT ausente, inválido o expirado |
| `task-not-found` | 404 | La tarea no existe o pertenece a otro usuario |
| `route-not-found` | 404 | La ruta no existe |
| `invalid-status-transition` | 409 | Transición no permitida |
| `version-conflict` | 409 | Otra petición modificó la tarea al mismo tiempo |
| `email-already-registered` | 409 | Registro con un email existente |
| `payload-too-large` | 413 | El cuerpo supera el tamaño permitido |
| `unsupported-media-type` | 415 | El cuerpo no es JSON |
| `rate-limit-exceeded` | 429 | Demasiados intentos en `/auth` |
| `internal-error` | 500 | Error no previsto. El detalle solo queda en los logs. |
| `report-unavailable` | 503 | El worker no pudo generar el reporte |
