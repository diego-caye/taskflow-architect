variable "region" {
  description = "AWS region for everything except the CloudFront certificate."
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Environment name, used in resource names and tags."
  type        = string
  default     = "production"
}

variable "domain_name" {
  description = "Public domain of the application, for example taskflow.example.com."
  type        = string
}

variable "hosted_zone_id" {
  description = "Route 53 hosted zone that contains the domain."
  type        = string
}

variable "image_tag" {
  description = "Tag of the images to deploy: the commit they were built from."
  type        = string

  validation {
    condition     = var.image_tag != "latest"
    error_message = "Use an immutable tag. With \"latest\" there is no way to know what is running or to roll back."
  }
}

variable "alarm_email" {
  description = "Address that receives the alarms."
  type        = string
}

variable "vpc_cidr" {
  description = "Address range of the VPC."
  type        = string
  default     = "10.20.0.0/16"
}

variable "api_desired_count" {
  description = "Number of API tasks. Two or more survive the loss of an availability zone."
  type        = number
  default     = 2
}

variable "worker_desired_count" {
  description = "Number of worker tasks."
  type        = number
  default     = 2
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.small"
}

variable "mq_instance_type" {
  description = "Amazon MQ instance type. RabbitMQ 4 is only available on mq.m7g."
  type        = string
  default     = "mq.m7g.medium"
}

variable "mq_deployment_mode" {
  description = "SINGLE_INSTANCE is enough because the outbox keeps the events while the broker is down. CLUSTER_MULTI_AZ removes that delay at about three times the cost."
  type        = string
  default     = "SINGLE_INSTANCE"

  validation {
    condition     = contains(["SINGLE_INSTANCE", "CLUSTER_MULTI_AZ"], var.mq_deployment_mode)
    error_message = "RabbitMQ supports SINGLE_INSTANCE and CLUSTER_MULTI_AZ."
  }
}

variable "log_retention_days" {
  description = "Days that CloudWatch keeps the logs."
  type        = number
  default     = 30
}
