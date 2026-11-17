# modules/networking

VPC with public, private application and private database subnets in two AZs; Internet Gateway; NAT Gateway (one, or one per AZ); route tables where the database tier has no internet route; a free S3 gateway endpoint so ECR image layers do not go through NAT. Design: docs/06, section 1.
