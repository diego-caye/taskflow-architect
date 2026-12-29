resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}

# One server with a database and a user per service, as in local. The one-off task "db-bootstrap"
# creates them, because RDS has no initialization scripts.
resource "aws_db_instance" "main" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = "18"
  instance_class = var.db_instance_class

  allocated_storage     = 20
  max_allocated_storage = 100
  storage_type          = "gp3"
  storage_encrypted     = true

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.main["db"].id]
  publicly_accessible    = false
  multi_az               = true

  username = "taskflow_admin"
  # RDS creates and rotates this password, and Terraform never sees it.
  manage_master_user_password = true

  backup_retention_period         = 7
  copy_tags_to_snapshot           = true
  deletion_protection             = true
  final_snapshot_identifier       = "${local.name}-final"
  enabled_cloudwatch_logs_exports = ["postgresql"]
}

resource "aws_mq_broker" "main" {
  broker_name                = local.name
  engine_type                = "RabbitMQ"
  engine_version             = "4.3"
  host_instance_type         = var.mq_instance_type
  deployment_mode            = var.mq_deployment_mode
  auto_minor_version_upgrade = true
  publicly_accessible        = false
  security_groups            = [aws_security_group.main["mq"].id]
  subnet_ids                 = var.mq_deployment_mode == "SINGLE_INSTANCE" ? [aws_subnet.private[0].id] : aws_subnet.private[*].id

  user {
    username = "taskflow"
    password = random_password.mq.result
  }

  logs {
    general = true
  }
}
