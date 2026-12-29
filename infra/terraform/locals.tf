data "aws_caller_identity" "current" {}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name          = "taskflow-${var.environment}"
  account_id    = data.aws_caller_identity.current.account_id
  azs           = slice(data.aws_availability_zones.available.names, 0, 2)
  origin_domain = "origin.${var.domain_name}"

  api_port    = 3000
  worker_port = 8000

  # What each container runs. "db-bootstrap" is a one-off task that creates databases and roles.
  workloads = toset(["api", "worker", "db-bootstrap"])

  tags = {
    Project     = "taskflow"
    Environment = var.environment
    ManagedBy   = "terraform"
  }
}
