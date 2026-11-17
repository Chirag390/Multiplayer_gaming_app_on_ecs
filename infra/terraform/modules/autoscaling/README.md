# modules/autoscaling

CPU target-tracking autoscaling for ECS services (Phase 10). Each service has a minimum, a maximum and a CPU target; the game service can disable scale-in so tasks with live matches are never removed by the autoscaler.
