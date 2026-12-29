# ADR 0003: Transactional Outbox con consumidor idempotente

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

Crear una tarea implica dos escrituras en sistemas distintos: la fila en PostgreSQL y el evento en RabbitMQ. No comparten transacción. Si el proceso muere entre ambas, queda una tarea sin evento o un evento de una tarea que no existe.

## Decisión

**En la API:**
1. La tarea y su evento se guardan en la misma transacción. El evento va a una tabla `outbox`.
2. Un relay dentro del proceso de la API lee los pendientes con `FOR UPDATE SKIP LOCKED`, los publica y los marca como enviados solo cuando RabbitMQ confirma.
3. Se publica con `mandatory`. Sin una cola enlazada, RabbitMQ confirmaría el mensaje y lo descartaría; así lo devuelve y el evento sigue pendiente.

**En el worker:**
- El evento se aplica con un upsert condicionado a que su `version` sea mayor que la guardada.
- Eliminar deja un tombstone. Sin él, un evento atrasado volvería a crear la tarea.

La `version` también sirve de bloqueo optimista en la API: si dos peticiones modifican la misma tarea a la vez, una recibe 409.

## Alternativas descartadas

- **Publicar después del commit:** más simple, pero pierde eventos si el proceso muere o el broker no responde.
- **Change Data Capture (Debezium):** elimina el relay, pero suma infraestructura desproporcionada para este volumen.
- **Tabla de eventos procesados en el worker:** detecta duplicados, pero no eventos fuera de orden. La `version` resuelve ambos casos.
- **Relay en un proceso aparte:** permite escalarlo por separado. No hace falta todavía, y `SKIP LOCKED` ya permite varias réplicas de la API.

## Consecuencias

- Con RabbitMQ caído, la API sigue operando y los eventos salen cuando vuelve. Por eso `/health/ready` no depende del broker.
- Puede haber duplicados si el proceso muere entre la confirmación y la marca de enviado. El consumidor los descarta.
- El reporte va ligeramente atrasado respecto a las tareas, y por eso incluye `generatedAt`.
- La tabla `outbox` crece, así que el relay borra los eventos ya enviados que superan el periodo de retención.
