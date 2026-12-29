# ADR 0005: Secretos generados al arrancar y leídos desde archivos

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

`docker compose up --build` debe funcionar en un clon limpio, sin crear un `.env` a mano y sin credenciales en el repositorio. Una contraseña por defecto cumpliría lo primero, pero no lo segundo.

## Decisión

Un servicio one-shot, `secrets-init`, genera secretos aleatorios en un volumen la primera vez y termina. Los demás esperan a que acabe bien.

- **Es idempotente.** Nunca sobrescribe un secreto existente.
- **Cada servicio tiene su directorio,** propiedad de su UID y con archivos de solo lectura para ese usuario (`0400`). Los contenedores no corren como root, así que uno no puede leer los secretos de otro.
- **Cada pieza los recibe como sabe leerlos:**

| Servicio | Mecanismo |
|---|---|
| PostgreSQL | `POSTGRES_PASSWORD_FILE`, y un script de inicialización que crea las dos bases y sus usuarios |
| RabbitMQ | Un archivo generado en `conf.d`. La imagen oficial aborta si recibe `RABBITMQ_DEFAULT_PASS_FILE`. |
| API y worker | Variables `*_FILE` leídas al arrancar |

- **La API y el worker aceptan `X` o `X_FILE`.** En ECS, Secrets Manager entrega los secretos como variables de entorno.

## Alternativas descartadas

- **`.env` con valores de ejemplo:** exige un paso manual y suele acabar con el valor de ejemplo en producción.
- **`secrets` de Compose:** necesita que los archivos existan en el host antes de arrancar.
- **Vault:** resuelve rotación y auditoría, pero es otro sistema que operar para un entorno local.

## Consecuencias

- Los secretos no aparecen en el repositorio, en las imágenes ni en `docker inspect`.
- Están en texto plano dentro del volumen. Quien administra Docker en el host puede leerlos.
- PostgreSQL y RabbitMQ solo aplican las credenciales al crear sus datos. Borrar únicamente el volumen de secretos deja el sistema sin acceso. Para empezar de cero se usa `docker compose down -v`, que elimina todo.
- No hay rotación automática. En AWS corresponde a Secrets Manager.
