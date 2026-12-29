# ADR 0001: Arquitectura hexagonal en la API

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

La API tiene reglas propias (transiciones de estado, propiedad de las tareas) y depende de cuatro piezas externas: PostgreSQL, RabbitMQ, el worker y las librerías de JWT y hash. Si las reglas se mezclan con esas piezas, probar una transición exige levantar una base de datos.

## Decisión

Separar la API en cuatro capas, con dependencias que apuntan siempre hacia el dominio:

| Capa | Contiene | Puede importar |
|---|---|---|
| `domain` | Entidad `Task`, transiciones, errores | nada externo |
| `application` | Casos de uso y puertos (interfaces) | `domain` |
| `infrastructure` | PostgreSQL, RabbitMQ, JWT, argon2, cliente del worker | `application`, `domain` |
| `http` | Rutas, esquemas, manejo de errores | `application`, `domain` |

- Las dependencias se conectan a mano en un único composition root (`main.ts`), sin framework de inyección.
- Una regla de lint impide que `domain` y `application` importen de las capas externas, para que el límite no dependa solo de la disciplina.
- No hay un Unit of Work. Cada caso de uso modifica un solo agregado, así que basta con que `TaskRepository.save(task, event)` y `delete(task, event)` apliquen el cambio y guarden su evento en la misma transacción.

El worker no replica esta estructura. Tiene un solo flujo de entrada y uno de salida, y le basta con separar cálculo, persistencia y transporte.

## Alternativas descartadas

- **Capas con el ORM en los servicios:** menos archivos, pero las reglas quedan atadas a la base de datos.
- **NestJS:** aporta estructura e inyección, pero esconde el cableado que aquí conviene poder leer y explicar.

## Consecuencias

- Los casos de uso se prueban con fakes en memoria, en milisegundos.
- Hay más archivos e interfaces que en un CRUD directo. Se justifica por las cuatro integraciones, no por el CRUD.
- Un fake puede comportarse distinto a PostgreSQL. Por eso ambos repositorios pasan la misma suite de tests.
