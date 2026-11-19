# Self-hosted data store: one EC2 instance running PostgreSQL and Redis in Docker.
#
# For accounts where RDS and ElastiCache cannot be created (learner accounts). The application
# does not notice the difference: it only sees DATABASE_URL and REDIS_URL. What this gives up
# compared with RDS + ElastiCache, and how each gap is narrowed:
#
#   managed failover (Multi-AZ)   -> automatic EC2 recovery onto new hardware (same IP, same data)
#   managed backups / PITR        -> daily EBS snapshots (7 kept) + a pg_dump to S3 before every
#                                    migration (ci/scripts/backup-db.sh)
#   managed patching              -> yours: rebuild the instance, data survives on its own volume
#
# Placement: a private app subnet (outbound through NAT, to install Docker and pull images).
# Nothing can reach it from the internet; only the api and game tasks may open 5432 and 6379.

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

# The data volume must be in the same Availability Zone as the instance: take it from the subnet.
data "aws_subnet" "host" {
  id = var.subnet_id
}

# Amazon Linux 2023: includes the SSM agent and the AWS CLI.
data "aws_ssm_parameter" "al2023" {
  name = var.architecture == "arm64" ? "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64" : "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

resource "random_password" "db" {
  length  = 32
  special = false
}

resource "random_password" "redis" {
  length  = 40
  special = false
}

# Outbound only: package installs and image pulls through the NAT Gateway. Inbound rules come
# from the rds and redis security groups, which the instance also carries.
resource "aws_security_group" "host" {
  name        = "${var.name}-data-host"
  description = "Data host: outbound HTTPS and HTTP for packages and images"
  vpc_id      = var.vpc_id
  tags        = { Name = "${var.name}-data-host" }
}

resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.host.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "http" {
  security_group_id = aws_security_group.host.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

# ---- backups bucket: pg_dump files written before each migration ----
resource "aws_s3_bucket" "backups" {
  bucket        = "${var.name}-db-backups-${data.aws_caller_identity.current.account_id}"
  force_destroy = var.force_destroy
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "expire-old-backups"
    status = "Enabled"
    filter {}
    expiration {
      days = var.backup_retention_days
    }
  }
}

# ---- instance identity: Session Manager access and the backups bucket, nothing else ----
data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "host" {
  name               = "${var.name}-data-host"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.host.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "backups" {
  statement {
    actions   = ["s3:PutObject", "s3:GetObject"]
    resources = ["${aws_s3_bucket.backups.arn}/*"]
  }
  statement {
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.backups.arn]
  }
}

resource "aws_iam_role_policy" "backups" {
  name   = "db-backups"
  role   = aws_iam_role.host.id
  policy = data.aws_iam_policy_document.backups.json
}

resource "aws_iam_instance_profile" "host" {
  name = "${var.name}-data-host"
  role = aws_iam_role.host.name
}

# ---- the data volume: separate from the instance, so replacing the instance keeps the data ----
resource "aws_ebs_volume" "data" {
  availability_zone = data.aws_subnet.host.availability_zone
  size              = var.volume_size_gb
  type              = "gp3"
  encrypted         = true
  tags = {
    Name     = "${var.name}-data"
    Snapshot = "${var.name}-data" # selects this volume for the daily snapshot policy below
  }
}

resource "aws_instance" "host" {
  ami                    = data.aws_ssm_parameter.al2023.value
  instance_type          = var.instance_type
  subnet_id              = var.subnet_id
  vpc_security_group_ids = concat([aws_security_group.host.id], var.extra_security_group_ids)
  iam_instance_profile   = aws_iam_instance_profile.host.name

  metadata_options {
    http_tokens = "required" # IMDSv2 only
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }

  maintenance_options {
    auto_recovery = "default" # recover onto healthy hardware after a host failure
  }

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    name             = var.name
    volume_id_nodash = replace(aws_ebs_volume.data.id, "-", "")
    db_name          = var.db_name
    db_username      = var.db_username
    db_password      = random_password.db.result
    redis_password   = random_password.redis.result
  })
  user_data_replace_on_change = true

  tags = { Name = "${var.name}-data-host" }

  lifecycle {
    ignore_changes = [ami] # a newer AMI must not replace the database host on a routine apply
  }
}

resource "aws_volume_attachment" "data" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.data.id
  instance_id = aws_instance.host.id
}

# Explicit recovery alarm as well: if AWS's system status check fails, move to new hardware.
resource "aws_cloudwatch_metric_alarm" "recover" {
  alarm_name          = "${var.name}-data-host-recover"
  alarm_description   = "Recover the data host onto healthy hardware when the system check fails"
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  dimensions          = { InstanceId = aws_instance.host.id }
  alarm_actions       = compact(["arn:aws:automate:${data.aws_region.current.region}:ec2:recover", var.alerts_topic_arn])
}

# ---- daily snapshots of the data volume, 7 kept (Data Lifecycle Manager) ----
data "aws_iam_policy_document" "dlm_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["dlm.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "dlm" {
  name               = "${var.name}-dlm"
  assume_role_policy = data.aws_iam_policy_document.dlm_assume.json
}

resource "aws_iam_role_policy_attachment" "dlm" {
  role       = aws_iam_role.dlm.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "daily" {
  description        = "${var.name} data volume daily snapshots" # DLM allows only letters, digits, spaces, _ and -
  execution_role_arn = aws_iam_role.dlm.arn
  state              = "ENABLED"

  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { Snapshot = "${var.name}-data" }

    schedule {
      name      = "daily"
      copy_tags = true
      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["21:00"] # UTC = 02:30 in India
      }
      retain_rule {
        count = var.snapshot_retention_count
      }
    }
  }
}
