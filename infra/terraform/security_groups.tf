# Chain: CloudFront -> alb -> api -> worker, and from api and worker to db and mq. Every rule points
# to another security group. The exceptions are the edge, which uses the list of addresses that AWS
# maintains for CloudFront, and the HTTPS egress.

data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

locals {
  security_groups = {
    alb          = "Load balancer, reachable only from CloudFront"
    api          = "API tasks"
    worker       = "Worker tasks"
    db-bootstrap = "One-off task that prepares the databases"
    db           = "PostgreSQL"
    mq           = "RabbitMQ"
  }

  # Each entry opens the port on the target and allows it on the source.
  internal_flows = {
    alb-to-api         = { from = "alb", to = "api", port = local.api_port }
    api-to-worker      = { from = "api", to = "worker", port = local.worker_port }
    api-to-db          = { from = "api", to = "db", port = 5432 }
    worker-to-db       = { from = "worker", to = "db", port = 5432 }
    db-bootstrap-to-db = { from = "db-bootstrap", to = "db", port = 5432 }
    api-to-mq          = { from = "api", to = "mq", port = 5671 }
    worker-to-mq       = { from = "worker", to = "mq", port = 5671 }
  }
}

resource "aws_security_group" "main" {
  for_each = local.security_groups

  name        = "${local.name}-${each.key}"
  description = each.value
  vpc_id      = aws_vpc.main.id

  tags = { Name = "${local.name}-${each.key}" }
}

resource "aws_vpc_security_group_ingress_rule" "cloudfront_to_alb" {
  security_group_id = aws_security_group.main["alb"].id
  description       = "HTTPS from CloudFront"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_ingress_rule" "internal" {
  for_each = local.internal_flows

  security_group_id            = aws_security_group.main[each.value.to].id
  referenced_security_group_id = aws_security_group.main[each.value.from].id
  description                  = each.key
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_egress_rule" "internal" {
  for_each = local.internal_flows

  security_group_id            = aws_security_group.main[each.value.from].id
  referenced_security_group_id = aws_security_group.main[each.value.to].id
  description                  = each.key
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

# Fargate needs it to reach ECR, Secrets Manager and CloudWatch, whose addresses are not fixed.
# Interface VPC endpoints would remove this rule, for about the price of the NAT gateway.
resource "aws_vpc_security_group_egress_rule" "tasks_https" {
  for_each = local.workloads

  security_group_id = aws_security_group.main[each.key].id
  description       = "HTTPS to the AWS APIs"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
