# TaskFlow Architect

Gestión de tareas con tres servicios: una API en TypeScript, un worker en Python que genera reportes y un frontend en React. Se comunican por eventos con RabbitMQ y cada servicio tiene su propia base de datos.

> En construcción. Los contratos están en [`contracts/`](contracts/README.md) y las decisiones en [`docs/adr/`](docs/adr).

```bash
docker compose up --build
```
