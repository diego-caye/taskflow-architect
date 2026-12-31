# TaskFlow Architect

Gestión de tareas con reportes de productividad. Son tres servicios: una API en TypeScript, un worker en Python que calcula las métricas y una web en React. La API y el worker se comunican por eventos con RabbitMQ y cada uno tiene su propia base de datos.

## Quick start

Solo hace falta Docker con Compose 2.17 o posterior.

```bash
docker compose up --build
```

- **Aplicación:** <http://localhost:8080>
- **Documentación de la API:** <http://localhost:8080/api/docs>

No hay que crear un `.env` ni escribir contraseñas: se generan en el primer arranque, dentro de un volumen de Docker. Para cambiar el puerto u otro valor, copia [`.env.example`](.env.example) a `.env`. Para borrar todo, datos y secretos incluidos: `docker compose down -v`.

## Arquitectura

```mermaid
flowchart LR
  browser([Navegador]) -->|HTTP| nginx[Nginx<br/>web y proxy]
  nginx -->|/api| api[API<br/>TypeScript, Fastify]
  api -->|tarea y evento,<br/>misma transacción| apidb[(PostgreSQL<br/>taskflow_api)]
  api -->|"task.*"| mq[[RabbitMQ]]
  mq --> worker[Worker<br/>Python, FastAPI]
  worker --> workerdb[(PostgreSQL<br/>taskflow_worker)]
  api -->|pide el reporte,<br/>HTTP interno| worker
  mq -.->|no se pudo procesar| dlq[[DLQ]]
```

1. **Cambiar una tarea.** La API guarda la tarea y su evento en la misma transacción y responde. Un relay publica el evento después.
2. **Procesar el evento.** El worker actualiza su propia copia de los datos, con solo lo que las métricas necesitan.
3. **Pedir un reporte.** La API llama al worker, que lo calcula en el momento sobre esa copia.

Los eventos mantienen los datos al día y el reporte se genera al pedirlo, porque es una consulta rápida. Si tardara, tendría sentido generarlo en segundo plano ([ADR 0004](docs/adr/0004-worker-owned-projection.md)).

Solo Nginx publica un puerto. Las bases, el broker y el worker están en una red interna.

## Patrones y dónde están

| Patrón | Problema que resuelve | Dónde |
|---|---|---|
| Arquitectura hexagonal | Probar las reglas sin base de datos ni broker | [`services/api/src`](services/api/src), con los puertos en [`ports.ts`](services/api/src/application/ports.ts) |
| Composition root | Ver en un solo sitio qué implementación usa cada puerto | [`main.ts`](services/api/src/main.ts) |
| Repository | Que los casos de uso no conozcan SQL | [`postgres-task-repository.ts`](services/api/src/infrastructure/persistence/postgres-task-repository.ts) |
| Transactional Outbox | No perder eventos si RabbitMQ o el proceso caen | [`outbox-relay.ts`](services/api/src/infrastructure/messaging/outbox-relay.ts) |
| Bloqueo optimista | Que dos cambios simultáneos no se pisen | Columna `version`, en el mismo repositorio |
| Consumidor idempotente | Eventos repetidos o fuera de orden | [`projection.py`](services/worker/app/persistence/projection.py) |
| Dead-letter queue | Que un mensaje defectuoso no bloquee a los demás y se pueda reprocesar | [`rabbitmq.py`](services/worker/app/consumer/rabbitmq.py), y [`redrive.py`](services/worker/app/redrive.py) para reprocesar |
| Strategy | Añadir formatos de reporte sin tocar los que hay | [`formats.py`](services/worker/app/reports/formats.py) |
| Máquina de estados | Impedir transiciones inválidas | [`task.ts`](services/api/src/domain/task.ts) |

**Añadir un formato de reporte** son tres pasos: una clase en `formats.py`, su registro en [`main.py`](services/worker/app/main.py) y su nombre en `REPORT_FORMATS` de `ports.ts`. Puede ser binario, como Excel o PDF.

### SOLID en la API

| Principio | Cómo se aplica |
|---|---|
| Responsabilidad única | Un caso de uso por clase, en [`application`](services/api/src/application). Las reglas de estado están solo en [`task.ts`](services/api/src/domain/task.ts). |
| Abierto/cerrado | Cambiar de base de datos o de broker es escribir otro adaptador en [`infrastructure`](services/api/src/infrastructure). Los casos de uso no se tocan. |
| Sustitución de Liskov | [La misma suite](services/api/test/support/task-repository-contract.ts) corre contra el repositorio [en memoria](services/api/test/support/fakes.ts) y el de [PostgreSQL](services/api/src/infrastructure/persistence/postgres-task-repository.ts). |
| Segregación de interfaces | Puertos pequeños en [`ports.ts`](services/api/src/application/ports.ts). Cada grupo de [rutas](services/api/src/http/routes) recibe solo los casos de uso que necesita. |
| Inversión de dependencias | Los casos de uso dependen de puertos. Las implementaciones se eligen en [`main.ts`](services/api/src/main.ts). |

## Decisiones principales

| Decisión | Qué se gana | Qué cuesta | Detalle |
|---|---|---|---|
| Hexagonal solo en la API | Casos de uso probados en milisegundos | Más archivos que un CRUD directo | [ADR 0001](docs/adr/0001-hexagonal-architecture.md) |
| RabbitMQ y no Kafka ni SQS | Reintentos y DLQ incluidos, igual en local y en AWS | Un componente más que operar | [ADR 0002](docs/adr/0002-rabbitmq-as-message-broker.md) |
| Outbox | La API funciona aunque RabbitMQ esté caído | El reporte va ligeramente atrasado | [ADR 0003](docs/adr/0003-transactional-outbox.md) |
| Una base por servicio | Cada servicio cambia su esquema sin romper al otro | Datos duplicados | [ADR 0004](docs/adr/0004-worker-owned-projection.md) |
| Secretos generados al arrancar | Ninguna credencial en el repositorio | Quien administra Docker en el servidor puede leerlos | [ADR 0005](docs/adr/0005-generated-file-based-secrets.md) |

### Dónde se guarda el JWT

La web lo guarda en `sessionStorage`: sobrevive a una recarga y desaparece al cerrar la pestaña. El riesgo es que un script inyectado (XSS) podría leerlo. Se reduce con una CSP que solo permite scripts propios y con tokens de 30 minutos.

La alternativa es una cookie `HttpOnly`, que JavaScript no puede leer, pero exige protección contra CSRF. La elegiría junto con los refresh tokens, que sí necesitan un sitio más seguro porque duran más.

## Probar la API con curl

```bash
API=http://localhost:8080/api/v1

curl -X POST $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"ana@example.com","password":"una-clave-larga"}'

TOKEN=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"ana@example.com","password":"una-clave-larga"}' \
  | sed 's/.*"accessToken":"\([^"]*\)".*/\1/')

curl -X POST $API/tasks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Preparar la demo"}'

curl "$API/tasks?status=pending&limit=10" -H "Authorization: Bearer $TOKEN"

# Sustituye <id> por el de la tarea
curl -X PATCH "$API/tasks/<id>/status" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"completed"}'

curl "$API/reports/tasks?format=json" -H "Authorization: Bearer $TOKEN"
curl "$API/reports/tasks?format=csv" -H "Authorization: Bearer $TOKEN"
```

Los errores siguen el RFC 9457. La lista completa está en [`contracts/`](contracts/README.md#3-errores-de-la-api-pública).

## Tests

Todo corre en contenedores, sin instalar Node ni Python. Cada comando incluye lint, tipos y tests.

```bash
docker compose -f docker-compose.test.yml run --rm --build api-tests
docker compose -f docker-compose.test.yml run --rm --build worker-tests
docker compose -f docker-compose.test.yml run --rm --build web-tests
docker compose -f docker-compose.test.yml down

# De extremo a extremo, con la aplicación en marcha
docker compose run --rm smoke
```

- Los tests de integración usan PostgreSQL y RabbitMQ reales.
- La misma suite se ejecuta contra el repositorio en memoria y el de PostgreSQL, para que el fake no se aleje del real.
- La API y el worker prueban contra los mismos ejemplos de eventos de [`contracts/events/examples`](contracts/events/examples).

## Despliegue

**En un servidor Ubuntu.** El script crea un usuario de sistema, instala las unidades de systemd, configura el firewall y programa una copia de seguridad diaria. Se puede repetir para actualizar.

```bash
sudo scripts/deploy.sh --dry-run   # muestra lo que haría, sin cambiar nada
sudo scripts/deploy.sh
```

Dos advertencias:
- **Docker no respeta ufw.** Un puerto publicado por un contenedor queda abierto aunque ufw lo bloquee. Aquí solo Nginx publica uno.
- **El grupo `docker` equivale a root.** Por eso el usuario del servicio no tiene shell y no puede modificar el código que ejecuta.

**En AWS.** Terraform está en [`infra/terraform`](infra/terraform) y la explicación en [`docs/aws.md`](docs/aws.md). Está validado, pero no se ha desplegado.

## Operación

| Situación | Qué hacer |
|---|---|
| Hay mensajes en la DLQ | Corregir la causa y devolverlos a la cola: `docker compose exec worker python -m app.redrive` |
| Los datos del worker se perdieron o no cuadran | Reconstruirlos (ver abajo) |
| Restaurar una copia de seguridad | Seguir la cabecera de [`backup.sh`](scripts/backup.sh) y después reconstruir los datos del worker |

Los datos del worker se derivan de los de la API, así que siempre se pueden rehacer:

```bash
docker compose exec postgres psql -U postgres -d taskflow_worker -c 'TRUNCATE task_projection'
docker compose exec api node dist/republish.js   # vuelve a emitir el último evento de cada tarea
```

## Limitaciones conocidas

- **Sin HTTPS en local ni en el servidor.** `deploy.sh` publica HTTP y necesita delante un proxy que termine TLS. En ese caso hay que poner `TRUSTED_PROXY_HOPS=2` en `.env`, para que el límite de intentos siga contando por cliente. En AWS lo hacen CloudFront y el ALB.
- **Las copias de seguridad se quedan en el mismo servidor.** Protegen de un error, no de perder la máquina. Falta enviarlas fuera.
- **Una sesión no se puede revocar.** El token vale hasta que caduca, a los 30 minutos.
- **El límite de intentos de login se cuenta por réplica.** Con varias réplicas de la API, el límite real se multiplica.
- **El registro revela si un email ya existe.** Evitarlo exige verificar el email por correo.
- **Un solo usuario de RabbitMQ** para la API y el worker. Lo correcto serían dos, con permisos distintos.
- **El reporte es eventualmente consistente.** Normalmente tarda menos de un segundo en reflejar un cambio. Incluye la hora en que se calculó.
- **Paginación por offset.** Es simple, pero se vuelve lenta con listas muy largas.

## Qué mejoraría con una semana más

Por orden de prioridad:

1. **Refresh tokens con rotación, en cookie `HttpOnly`.** Permite cerrar sesiones y acortar la vida del token de acceso. Es la mayor carencia de seguridad.
2. **OpenTelemetry.** Hoy un `correlationId` une los logs de los dos servicios. Con trazas se vería además cuánto tarda cada paso, incluido el tiempo en la cola.
3. **Desplegar en un entorno real de AWS,** para comprobar lo que la validación de Terraform no puede: permisos, tiempos de arranque y que los reintentos en Amazon MQ se comporten igual que en local.
4. **Tests de contrato con Pact.** Los ejemplos compartidos cubren los eventos. En el endpoint interno del reporte, cada lado se prueba por separado y solo el smoke test los prueba juntos.
5. **Usuarios de RabbitMQ separados** y límite de intentos compartido entre réplicas.
6. **Pruebas de carga,** para fijar con datos el tamaño de los pools, el lote del relay y el número de réplicas.

## Estructura

```
contracts/            Eventos, endpoint interno y errores: lo que cruza entre servicios
services/
  api/                domain, application, infrastructure y http
  worker/             consumidor, proyección, reportes
  web/                React: un único cliente HTTP y una carpeta por función
infra/
  nginx/  postgres/  secrets-init/   Lo que usa Docker Compose
  terraform/          AWS
scripts/              Despliegue en Ubuntu, copias de seguridad y systemd
tests/e2e/            Smoke test
docs/                 Decisiones (adr/) y AWS
```
