# modules/ecs

ECS cluster (Container Insights), task definitions for api, game and the migration task, and the two Fargate services with rolling deployments and the circuit breaker. Terraform creates the first revision with a placeholder image; the pipeline deploys real images, and the services ignore those changes in Terraform (see the comment at the top of main.tf and ADR 0011).
