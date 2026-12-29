# ADR 0002: RabbitMQ como broker de eventos

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

El worker debe enterarse de los cambios en las tareas sin que la API espere por él ni falle si está caído. El volumen es bajo, hay un solo consumidor y todo debe levantarse en local con Docker Compose y poder llevarse a AWS.

## Decisión

Usar RabbitMQ con un exchange topic y una cola quorum propiedad del worker.

- **Cada consumidor es dueño de su cola.** Para sumar otro servicio se enlaza una cola nueva al exchange, sin tocar la API.
- **Los fallos tienen destino.** Ack manual después de persistir, reintentos acotados con backoff y una dead-letter queue.
- **El backoff ocurre dentro del worker,** sin colas de espera con TTL. El fallo transitorio típico es que su propia base no responda, y en ese caso avanzar al siguiente mensaje no ayuda.
- **Versión 4.3 y no 4.4,** porque es la más reciente que ofrece Amazon MQ y así local y AWS coinciden.

## Alternativas descartadas

| Opción | Por qué no |
|---|---|
| Kafka | Su ventaja es el log reproducible y el alto volumen. Aquí ninguno hace falta y su operación es más costosa. |
| Redis Streams | Ligero, pero los reintentos y la DLQ habría que construirlos. |
| Amazon SQS | Buena opción si solo existiera AWS. Obliga a emularlo en local y a escribir otro adaptador. |
| HTTP directo al worker | Acopla la disponibilidad de la API a la del worker. |
| `LISTEN/NOTIFY` de PostgreSQL | No persiste los mensajes si el consumidor está desconectado. |

## Consecuencias

- El mismo adaptador AMQP sirve en local y en Amazon MQ. Solo cambian la URL y el uso de TLS.
- Es un componente más que operar y vigilar. La alarma principal es que haya mensajes en la DLQ.
- La entrega es at-least-once, así que el consumidor debe ser idempotente ([ADR 0003](0003-transactional-outbox.md)).
- Una caída larga de la base del worker puede agotar los reintentos y dejar mensajes en la DLQ, que después hay que reprocesar.
- El soporte comunitario de la serie 4.3 termina el 31 de enero de 2027. Hay que subir de versión cuando Amazon MQ lo permita.
