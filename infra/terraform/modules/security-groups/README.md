# modules/security-groups

alb, api-tasks, game-tasks, rds and redis security groups. The ALB accepts port 80 only from CloudFront's managed prefix list; every other rule references another security group. Design: docs/06, section 2.
