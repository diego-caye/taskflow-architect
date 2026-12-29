# Despliegue en AWS

La configuración está en [`infra/terraform`](../infra/terraform). Está validada con `terraform fmt` y `terraform validate`; no se ha ejecutado `plan` ni `apply`.

```mermaid
flowchart LR
  user([Usuario]) --> dns[Route 53] --> cf[CloudFront]
  cf -->|"/"| s3[(S3: web)]
  cf -->|"/api/*"| alb

  subgraph vpc [VPC en 2 zonas de disponibilidad]
    subgraph public [Subredes públicas]
      alb[ALB con HTTPS]
      nat[NAT Gateway]
    end
    subgraph private [Subredes privadas]
      api[ECS Fargate: API]
      worker[ECS Fargate: worker]
      rds[(RDS PostgreSQL<br/>Multi-AZ, cifrado)]
      mq[[Amazon MQ<br/>RabbitMQ]]
    end
  end

  alb --> api
  api -->|SQL| rds
  api -->|eventos| mq
  mq --> worker
  worker -->|SQL| rds
  api -->|reporte, HTTP interno| worker
  api & worker -.-> nat -.-> aws[ECR, Secrets Manager,<br/>CloudWatch]
```

## Correspondencia con el entorno local

| Local | AWS | Qué cambia en el código |
|---|---|---|
| Nginx | CloudFront + S3 + ALB | Nada. Web y API siguen en el mismo origen, así que no hace falta CORS. |
| Contenedores de API y worker | ECS Fargate | Nada. Son las mismas imágenes. |
| PostgreSQL | RDS | Solo configuración: TLS con verificación del certificado |
| RabbitMQ 4.3 | Amazon MQ 4.3 | Solo configuración: puerto y TLS |
| `secrets-init` | Secrets Manager | Nada. La API y el worker aceptan `X` o `X_FILE`. |
| Nombre `worker` en la red de Docker | ECS Service Connect | Nada. La URL es la misma. |

## Seguridad

- **Entrada única.** El ALB solo acepta conexiones de CloudFront. Como esas direcciones las comparten todos sus clientes, exige además una cabecera secreta que solo añade nuestra distribución.
- **Security groups encadenados por referencia:** CloudFront → ALB → API → worker, y de ambos a RDS y Amazon MQ.
- **Dos roles por servicio.** El de ejecución solo descarga su imagen, escribe sus logs y lee sus secretos. El de la aplicación no tiene permisos, porque hoy no llama a ningún servicio de AWS.
- **Secretos fuera del state,** con valores efímeros y argumentos de solo escritura. Hay dos excepciones: la contraseña de Amazon MQ, porque el proveedor no ofrece esa opción, y la cabecera entre CloudFront y el ALB. Por eso el state debe estar en un bucket privado y cifrado.

## Primer despliegue

RDS no ejecuta scripts de inicialización y las imágenes deben existir antes que los servicios. Por eso se hace en dos pasos.

```bash
# 1. Infraestructura, sin tareas en marcha
terraform init -backend-config="bucket=<bucket>" -backend-config="key=taskflow.tfstate" -backend-config="region=us-east-1"
terraform apply -var api_desired_count=0 -var worker_desired_count=0

# 2. Publicar las tres imágenes en los repositorios de "terraform output ecr_repositories".
#    db-bootstrap es la imagen de infra/postgres.

# 3. Crear bases y roles, y aplicar las migraciones. Los valores salen de "terraform output one_off_tasks".
aws ecs run-task --cluster <cluster> --launch-type FARGATE --task-definition <db-bootstrap> \
  --network-configuration "awsvpcConfiguration={subnets=[<subredes>],securityGroups=[<sg de db-bootstrap>]}"
aws ecs run-task ... --task-definition <api> \
  --overrides '{"containerOverrides":[{"name":"api","command":["node","dist/migrate.js"]}]}'
aws ecs run-task ... --task-definition <worker> \
  --overrides '{"containerOverrides":[{"name":"worker","command":["alembic","upgrade","head"]}]}'

# 4. Arrancar los servicios y publicar la web
terraform apply
aws s3 sync services/web/dist "s3://<bucket>"
aws cloudfront create-invalidation --distribution-id <id> --paths /index.html
```

## Cada nueva versión

1. Construir las imágenes y publicarlas etiquetadas con el commit. Las etiquetas son inmutables.
2. Crear las definiciones de tarea nuevas sin tocar los servicios. ECS no permite cambiar la imagen al lanzar una tarea, así que las migraciones las necesitan:
   `terraform apply -target=aws_ecs_task_definition.main -var image_tag=<commit>`
3. Ejecutar las migraciones con esas definiciones, como en el paso 3 del primer despliegue. Deben ser compatibles con la versión que sigue en marcha: primero se añade, y lo que sobra se quita en una versión posterior.
4. `terraform apply -var image_tag=<commit>`. ECS arranca las tareas nuevas, espera a que pasen su health check y retira las anteriores. El worker termina antes de que empiece la API, para que nadie publique un evento que el consumidor aún no entiende.
5. Subir la web. Primero los archivos de `assets/`, cuyo nombre incluye un hash, y al final `index.html`.

## Rollback

| Qué falla | Qué hacer |
|---|---|
| Las tareas nuevas no arrancan | Nada. El circuit breaker de ECS vuelve solo a la versión anterior. |
| El error se descubre después | `terraform apply -var image_tag=<commit anterior>` |
| La web | Volver a subir la versión anterior de `index.html`. El bucket guarda versiones y los `assets/` antiguos siguen ahí. |
| Una migración | No se revierte: se corrige con otra. Por eso deben ser compatibles hacia atrás. |
| Datos dañados | Restaurar RDS a un momento de los últimos 7 días, en una instancia nueva. Después, [reconstruir los datos del worker](../README.md#operación). |

## Costos

Lo que se paga por hora, haya tráfico o no, es lo que más pesa:

| Factor | Cómo se controla |
|---|---|
| **Amazon MQ** | RabbitMQ 4 solo existe en `mq.m7g`. Se usa una sola instancia, porque el outbox guarda los eventos si el broker cae. El clúster en varias zonas cuesta unas tres veces más. |
| **RDS Multi-AZ** | Duplica el precio de la instancia. Se mantiene porque sin base de datos no hay servicio. |
| **NAT Gateway** | Uno en vez de dos. Si cae su zona, las tareas en marcha siguen, pero no arrancan nuevas hasta que vuelva. El tráfico de imágenes evita el NAT con el endpoint gratuito de S3. |
| **Fargate** | Dos tareas pequeñas por servicio |
| **ALB** | Precio fijo bajo |
| **CloudWatch** | Retención de 30 días |

En un entorno de pruebas se puede quitar Multi-AZ y dejar una tarea por servicio. No doy cifras porque dependen de la región y cambian: conviene calcularlas con AWS Pricing Calculator.

## Por qué Amazon MQ y no SQS

Amazon MQ habla el mismo protocolo que el RabbitMQ local, así que el publicador, el consumidor y los tests valen sin cambios. SQS sería más barato y no requiere operar un broker, pero obliga a escribir otro adaptador, a emularlo en local y a añadir SNS o EventBridge para que varios servicios reciban el mismo evento.

Elegiría SQS si el sistema fuera a vivir solo en AWS o si el costo fijo del broker pesara más que la portabilidad. El cambio quedaría en `services/api/src/infrastructure/messaging` y `services/worker/app/consumer`.

El reintento diferido de las colas quorum está [documentado en Amazon MQ](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/rabbitmq-43.html), aunque aquí solo se ha probado en local.

## Alarmas

| Alarma | Significado |
|---|---|
| Mensajes en la DLQ | Hay eventos sin procesar. También salta si el worker deja de informar, porque significa que no está consumiendo. |
| Eventos sin publicar | Alguno lleva más de 5 minutos en el outbox. La API sigue respondiendo, así que sin esta alarma nadie lo notaría. |
| Errores 5xx | De la API, o del ALB si no tiene tareas sanas |
| CPU | Más del 80 % durante 10 minutos en la API, el worker o RDS |

Con RabbitMQ 4, Amazon MQ no publica métricas por cola. El worker escribe cada minuto la profundidad de la DLQ en su log y un metric filter la convierte en métrica. La antigüedad del outbox funciona igual, desde el log de la API.
