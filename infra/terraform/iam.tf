data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }

    # Keeps ECS from using these roles on behalf of another account.
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account_id]
    }
  }
}

# Execution role: what ECS needs to start the container. The application cannot use it.

locals {
  workload_secrets = {
    api = [
      aws_secretsmanager_secret.generated["api-db-password"].arn,
      aws_secretsmanager_secret.generated["jwt-secret"].arn,
      aws_secretsmanager_secret.generated["worker-token"].arn,
      aws_secretsmanager_secret.mq.arn,
    ]
    worker = [
      aws_secretsmanager_secret.generated["worker-db-password"].arn,
      aws_secretsmanager_secret.generated["worker-token"].arn,
      aws_secretsmanager_secret.mq.arn,
    ]
    db-bootstrap = [
      aws_secretsmanager_secret.generated["api-db-password"].arn,
      aws_secretsmanager_secret.generated["worker-db-password"].arn,
      aws_db_instance.main.master_user_secret[0].secret_arn,
    ]
  }
}

resource "aws_iam_role" "execution" {
  for_each = local.workloads

  name               = "${local.name}-${each.key}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

data "aws_iam_policy_document" "execution" {
  for_each = local.workloads

  statement {
    sid     = "RegistryLogin"
    actions = ["ecr:GetAuthorizationToken"]
    # The only wildcard: this action does not support resource-level permissions. The token does not
    # give access to any repository by itself.
    resources = ["*"]
  }

  statement {
    sid = "PullOwnImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = [aws_ecr_repository.main[each.key].arn]
  }

  statement {
    sid     = "WriteOwnLogs"
    actions = ["logs:CreateLogStream", "logs:PutLogEvents"]
    # The suffix covers the streams of this log group, whose names depend on the task id.
    resources = ["${aws_cloudwatch_log_group.main[each.key].arn}:*"]
  }

  statement {
    sid       = "ReadOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = local.workload_secrets[each.key]
  }
}

resource "aws_iam_role_policy" "execution" {
  for_each = local.workloads

  name   = "execution"
  role   = aws_iam_role.execution[each.key].id
  policy = data.aws_iam_policy_document.execution[each.key].json
}

# Task role: what the application itself can do in AWS. Today that is nothing, because it only talks
# to PostgreSQL and RabbitMQ. A role without policies makes it explicit and gives each service its
# own place when it needs a permission.
resource "aws_iam_role" "task" {
  for_each = local.workloads

  name               = "${local.name}-${each.key}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}
