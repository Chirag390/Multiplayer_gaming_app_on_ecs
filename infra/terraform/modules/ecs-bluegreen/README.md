# modules/ecs-bluegreen

The production variant of `modules/ecs` (Phase 10, ADR 0012): the same cluster and task definitions, with the services under CodeDeploy for blue-green deployments. Each service gets a second (green) target group; a deployment starts a full green task set, waits for it to be healthy, switches the ALB rule to it in one step, and keeps the old blue tasks for a few minutes so live games finish. A failed deployment, or a rollback alarm during it, switches back automatically.

Dev keeps rolling deployments with `modules/ecs`. Once this module has run in prod, dev can move to it too and `modules/ecs` can be retired.

A private test listener on port 9000 (closed in the ALB security group) always points at the green target groups, which attaches them to the load balancer and gives CodeDeploy a test route.
