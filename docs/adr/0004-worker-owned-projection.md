# ADR 0004: Proyección propia del worker y reporte síncrono

- **Estado:** aceptada
- **Fecha:** 2026-12-29

## Contexto

El worker necesita datos de las tareas para calcular métricas, y el usuario espera ver el reporte en cuanto lo pide. Hay que decidir de dónde salen los datos y cómo se entrega el resultado.

## Decisión

- **Una base por servicio.** Un solo servidor PostgreSQL con dos bases y dos usuarios. Cada usuario solo puede conectarse a la suya.
- **El worker mantiene su propia proyección,** construida solo con eventos. Guarda lo que las métricas necesitan: identificadores, estado, versión y fechas. No guarda títulos.
- **El reporte se pide por HTTP interno.** La API llama al worker, que calcula sobre su proyección y responde en el momento.
- **El frontend solo habla con la API.** La API toma el `userId` del JWT validado y se identifica ante el worker con un token de servicio.

## Alternativas descartadas

| Opción | Por qué no |
|---|---|
| El worker lee la base de la API | Un cambio de esquema en la API rompería el worker en silencio. |
| La API calcula las métricas con un `GROUP BY` | Es lo más simple, pero deja al worker sin función y carga la base transaccional con analítica. |
| Generar el reporte de forma asíncrona y consultarlo después | Se justifica con reportes lentos. Aquí es una agregación por usuario y añadiría estados y almacenamiento. |
| Un servidor PostgreSQL por servicio | Aislamiento total, a cambio de más costo y operación. Los usuarios separados ya impiden el acceso cruzado. |

## Consecuencias

- Los servicios se despliegan y migran por separado.
- Los datos están duplicados y son eventualmente consistentes.
- La proyección es desechable: se vacía y se reconstruye con `node dist/republish.js`, que vuelve a emitir el último evento de cada tarea. Hace falta tras restaurar una copia de la API, porque las versiones retroceden y el worker ignoraría los eventos nuevos.
- Pedir un reporte sí requiere que el worker esté disponible. La llamada tiene timeout y, si falla, la API responde 503 sin afectar al resto de las operaciones.
- El consumidor y el endpoint comparten proceso y escalan juntos. Si la carga de uno creciera mucho más, habría que separarlos.
- El servidor PostgreSQL es un punto único de fallo para ambos servicios. En AWS se mitiga con Multi-AZ.
