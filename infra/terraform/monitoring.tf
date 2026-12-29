# Without KMS on purpose: CloudWatch cannot publish with the AWS managed key, and the messages only
# have the name of the alarm and its numbers.
resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# With RabbitMQ 4, Amazon MQ does not publish metrics per queue. The worker writes the depth of the
# dead letter queue to its log every minute, and this filter turns it into a metric.
resource "aws_cloudwatch_log_metric_filter" "dead_letters" {
  name           = "${local.name}-dead-letters"
  log_group_name = aws_cloudwatch_log_group.main["worker"].name
  pattern        = "{ $.dlqDepth >= 0 }"

  metric_transformation {
    namespace = "TaskFlow/${var.environment}"
    name      = "DeadLetterQueueDepth"
    value     = "$.dlqDepth"
  }
}

resource "aws_cloudwatch_metric_alarm" "dead_letters" {
  alarm_name          = "${local.name}-dead-letters"
  alarm_description   = "There are events that could not be processed, or the worker stopped consuming."
  namespace           = "TaskFlow/${var.environment}"
  metric_name         = aws_cloudwatch_log_metric_filter.dead_letters.metric_transformation[0].name
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  # Without data the worker is not connected to the broker, which is just as bad.
  treat_missing_data = "breaching"
  alarm_actions      = [aws_sns_topic.alarms.arn]
  ok_actions         = [aws_sns_topic.alarms.arn]
}

# The opposite end: events that never leave the API. It keeps answering as if nothing happened, so
# without this alarm the reports would just get old.
resource "aws_cloudwatch_log_metric_filter" "outbox" {
  name           = "${local.name}-outbox"
  log_group_name = aws_cloudwatch_log_group.main["api"].name
  pattern        = "{ $.outboxOldestSeconds >= 0 }"

  metric_transformation {
    namespace = "TaskFlow/${var.environment}"
    name      = "OutboxOldestEventAge"
    value     = "$.outboxOldestSeconds"
    unit      = "Seconds"
  }
}

resource "aws_cloudwatch_metric_alarm" "outbox" {
  alarm_name          = "${local.name}-outbox"
  alarm_description   = "There are events waiting for more than five minutes to be published."
  namespace           = "TaskFlow/${var.environment}"
  metric_name         = aws_cloudwatch_log_metric_filter.outbox.metric_transformation[0].name
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 300
  # The relay writes this value every minute. If it stops, events are not being published either.
  treat_missing_data = "breaching"
  alarm_actions      = [aws_sns_topic.alarms.arn]
  ok_actions         = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "http_5xx" {
  # From the application, and from the load balancer when it has no healthy task to send traffic to.
  for_each = toset(["HTTPCode_Target_5XX_Count", "HTTPCode_ELB_5XX_Count"])

  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = "The API is answering with server errors."
  namespace           = "AWS/ApplicationELB"
  metric_name         = each.key
  dimensions          = { LoadBalancer = aws_lb.main.arn_suffix }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 5
  # The load balancer only reports this metric when there are errors.
  treat_missing_data = "notBreaching"
  alarm_actions      = [aws_sns_topic.alarms.arn]
  ok_actions         = [aws_sns_topic.alarms.arn]
}

locals {
  cpu_alarms = {
    api = {
      namespace  = "AWS/ECS"
      dimensions = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.api.name }
    }
    worker = {
      namespace  = "AWS/ECS"
      dimensions = { ClusterName = aws_ecs_cluster.main.name, ServiceName = aws_ecs_service.worker.name }
    }
    db = {
      namespace  = "AWS/RDS"
      dimensions = { DBInstanceIdentifier = aws_db_instance.main.identifier }
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "cpu" {
  for_each = local.cpu_alarms

  alarm_name          = "${local.name}-${each.key}-cpu"
  alarm_description   = "Sustained high CPU in ${each.key}."
  namespace           = each.value.namespace
  metric_name         = "CPUUtilization"
  dimensions          = each.value.dimensions
  statistic           = "Average"
  period              = 60
  evaluation_periods  = 10
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}
