# Target-tracking autoscaling for ECS services: ECS adds tasks when average CPU rises above the
# target and removes them when it falls. Each service sets its own floor, ceiling and target.
#
# The game service sets scale_in = false: removing a game task ends the matches on it, so prod
# scales the game out automatically and in only by a deliberate change (or a deployment).

resource "aws_appautoscaling_target" "this" {
  for_each           = var.services
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${var.cluster_name}/${each.key}"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = var.services
  name               = "${var.cluster_name}-${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.this[each.key].service_namespace
  scalable_dimension = aws_appautoscaling_target.this[each.key].scalable_dimension
  resource_id        = aws_appautoscaling_target.this[each.key].resource_id

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
    target_value       = each.value.cpu_target
    disable_scale_in   = !each.value.scale_in
    scale_out_cooldown = 60  # react quickly to load
    scale_in_cooldown  = 300 # remove capacity slowly, to avoid flapping
  }
}
