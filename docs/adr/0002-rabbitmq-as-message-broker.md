# ADR 0002: RabbitMQ como broker de eventos

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

El worker debe enterarse de los cambios en las tareas sin que la API espere por él ni falle si está caído. El volumen es bajo, hay un solo consumidor y todo debe levantarse en local con Docker Compose y poder llevarse a AWS.

## Decisión

Usar RabbitMQ con un exchange topic y una cola quorum propiedad del worker.

- **Cada consumidor es dueño de su cola.** Para sumar otro servicio se enlaza una cola nueva al exchange, sin tocar la API.
- **Los fallos tienen destino.** Ack manual después de persistir. Un mensaje inválido va directo a la dead-letter queue y uno que falla por un error inesperado se reintenta un número acotado de veces antes de ir a ella.
- **Una caída de la base del worker no envía mensajes a la DLQ.** El mensaje está bien, así que espera y se reintenta sin límite.
- **La espera entre reintentos la aplica RabbitMQ,** con el reintento diferido de las colas quorum. Evita dormir dentro del worker y mantener colas auxiliares con TTL.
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
- Es un componente más que operar y vigilar. Hay dos alarmas principales: mensajes en la DLQ y eventos que llevan demasiado tiempo sin salir de la API.
- La entrega es at-least-once, así que el consumidor debe ser idempotente ([ADR 0003](0003-transactional-outbox.md)).
- Lo que llega a la DLQ exige corregir la causa y reprocesar con `python -m app.redrive`.
- El reintento diferido existe desde RabbitMQ 4.3 y [Amazon MQ lo documenta](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/rabbitmq-43.html), pero aquí solo se ha probado en local.
- El paso a la DLQ lo hace el broker sin confirmación (`at-most-once`): si un nodo cae en ese instante, el mensaje se puede perder. Se acepta porque los datos del worker se pueden reconstruir ([ADR 0004](0004-worker-owned-projection.md)).
- En local hay un solo nodo, así que la cola quorum aporta sus reintentos pero no alta disponibilidad.
- El soporte comunitario de la serie 4.3 termina el 31 de enero de 2027. Hay que subir de versión cuando Amazon MQ lo permita.
