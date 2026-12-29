output "url" {
  description = "Public address of the application."
  value       = "https://${var.domain_name}"
}

output "ecr_repositories" {
  description = "Where to push the image of each workload."
  value       = { for name, repository in aws_ecr_repository.main : name => repository.repository_url }
}

output "web_bucket" {
  description = "Bucket for the build of the web app."
  value       = aws_s3_bucket.web.id
}

output "cloudfront_distribution_id" {
  description = "Distribution to invalidate after publishing the web app."
  value       = aws_cloudfront_distribution.web.id
}

output "one_off_tasks" {
  description = "Values that \"aws ecs run-task\" needs for the bootstrap and the migrations."
  value = {
    cluster          = aws_ecs_cluster.main.name
    subnets          = aws_subnet.private[*].id
    security_groups  = { for name in local.workloads : name => aws_security_group.main[name].id }
    task_definitions = { for name, definition in aws_ecs_task_definition.main : name => definition.arn }
  }
}
