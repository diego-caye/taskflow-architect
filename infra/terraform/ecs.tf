resource "aws_ecs_cluster" "main" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

# Internal names between services. The API finds the worker at http://worker:8000, as in local.
resource "aws_service_discovery_http_namespace" "main" {
  name = local.name
}

resource "aws_cloudwatch_log_group" "main" {
  for_each = local.workloads

  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = var.log_retention_days
}

locals {
  rds_ca_file = "/etc/ssl/certs/rds-global-bundle.pem"
  mq_host     = split(":", trimprefix(aws_mq_broker.main.instances[0].endpoints[0], "amqps://"))[0]

  # libpq reads these by itself, in the worker and in psql.
  libpq_tls = {
    PGSSLMODE     = "verify-full"
    PGSSLROOTCERT = local.rds_ca_file
  }

  container = {
    api = {
      cpu    = 512
      memory = 1024
      port   = local.api_port
      environment = {
        PORT                = local.api_port
        LOG_LEVEL           = "info"
        DB_HOST             = aws_db_instance.main.address
        DB_NAME             = "taskflow_api"
        DB_USER             = "taskflow_api"
        DB_SSL              = "true"
        NODE_EXTRA_CA_CERTS = local.rds_ca_file
        RABBITMQ_HOST       = local.mq_host
        RABBITMQ_PORT       = 5671
        RABBITMQ_TLS        = "true"
        RABBITMQ_USER       = "taskflow"
        WORKER_URL          = "http://worker:${local.worker_port}"
        # The load balancer and CloudFront.
        TRUSTED_PROXY_HOPS = 2
      }
      secrets = {
        DB_PASSWORD       = aws_secretsmanager_secret.generated["api-db-password"].arn
        JWT_SECRET        = aws_secretsmanager_secret.generated["jwt-secret"].arn
        WORKER_TOKEN      = aws_secretsmanager_secret.generated["worker-token"].arn
        RABBITMQ_PASSWORD = aws_secretsmanager_secret.mq.arn
      }
      health_check = "wget -q -O /dev/null http://127.0.0.1:${local.api_port}/health/live"
    }

    worker = {
      # Includes the proxy that Service Connect adds to the task.
      cpu    = 512
      memory = 1024
      port   = local.worker_port
      environment = merge(local.libpq_tls, {
        PORT          = local.worker_port
        LOG_LEVEL     = "INFO"
        DB_HOST       = aws_db_instance.main.address
        DB_NAME       = "taskflow_worker"
        DB_USER       = "taskflow_worker"
        RABBITMQ_HOST = local.mq_host
        RABBITMQ_PORT = 5671
        RABBITMQ_TLS  = "true"
        RABBITMQ_USER = "taskflow"
      })
      secrets = {
        DB_PASSWORD       = aws_secretsmanager_secret.generated["worker-db-password"].arn
        WORKER_TOKEN      = aws_secretsmanager_secret.generated["worker-token"].arn
        RABBITMQ_PASSWORD = aws_secretsmanager_secret.mq.arn
      }
      health_check = "python -c \"import urllib.request as r; r.urlopen('http://127.0.0.1:${local.worker_port}/health/ready', timeout=2)\""
    }

    db-bootstrap = {
      cpu    = 256
      memory = 512
      port   = null
      environment = merge(local.libpq_tls, {
        PGHOST = aws_db_instance.main.address
        PGUSER = aws_db_instance.main.username
      })
      secrets = {
        # RDS stores a JSON document. The suffix selects one of its keys.
        PGPASSWORD         = "${aws_db_instance.main.master_user_secret[0].secret_arn}:password::"
        API_DB_PASSWORD    = aws_secretsmanager_secret.generated["api-db-password"].arn
        WORKER_DB_PASSWORD = aws_secretsmanager_secret.generated["worker-db-password"].arn
      }
      health_check = null
    }
  }
}

resource "aws_ecs_task_definition" "main" {
  for_each = local.container

  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution[each.key].arn
  task_role_arn            = aws_iam_role.task[each.key].arn
  # The previous revisions are what a rollback goes back to.
  skip_destroy = true

  container_definitions = jsonencode([merge(
    {
      name                   = each.key
      image                  = "${aws_ecr_repository.main[each.key].repository_url}:${var.image_tag}"
      essential              = true
      readonlyRootFilesystem = true
      environment            = [for name, value in each.value.environment : { name = name, value = tostring(value) }]
      secrets                = [for name, arn in each.value.secrets : { name = name, valueFrom = arn }]
      stopTimeout            = 30
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.main[each.key].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "ecs"
        }
      }
    },
    each.value.port == null ? {} : {
      portMappings = [{ name = "http", containerPort = each.value.port, protocol = "tcp" }]
    },
    each.value.health_check == null ? {} : {
      healthCheck = {
        command  = ["CMD-SHELL", each.value.health_check]
        interval = 15
        timeout  = 5
        # ECS replaces the tasks that fail this check, and a new task does not bring the database
        # back. This is long enough for RDS to fail over to the other zone.
        retries     = 10
        startPeriod = 30
      }
    },
    # The image of this task is the PostgreSQL server: run only the script that it carries.
    each.key == "db-bootstrap" ? {
      command = ["sh", "/docker-entrypoint-initdb.d/10-create-databases.sh"]
    } : {},
  )])
}

resource "aws_ecs_service" "api" {
  name            = "api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.main["api"].arn
  launch_type     = "FARGATE"
  desired_count   = var.api_desired_count

  health_check_grace_period_seconds = 30

  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.main["api"].id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = local.api_port
  }

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn
  }

  # If the new tasks do not become healthy, ECS goes back to the previous version by itself.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # A target group without a listener cannot receive tasks, and the client side of Service Connect
  # only learns the names that exist when its tasks start.
  depends_on = [aws_lb_listener_rule.api, aws_ecs_service.worker]
}

resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.main["worker"].arn
  launch_type     = "FARGATE"
  desired_count   = var.worker_desired_count

  # The API depends on this service, so this makes it wait: a consumer has to understand an event
  # before anybody publishes it.
  wait_for_steady_state = true

  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.main["worker"].id]
  }

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn

    service {
      port_name      = "http"
      discovery_name = "worker"

      client_alias {
        dns_name = "worker"
        port     = local.worker_port
      }
    }
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
}
