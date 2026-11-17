# What the pipeline needs to deploy, and nothing more:
#   1. the deploy settings, published in SSM Parameter Store under /<project>/<env>/deploy/,
#      so Jenkins reads cluster, subnets, bucket ... instead of having them pasted into a job
#   2. a least-privilege IAM policy for deploying, attached to an IAM user for your Jenkins
#      server (create its access key yourself; Terraform does not, so the key is not in state)

locals {
  prefix = "/${var.project}/${var.environment}/deploy"
}

resource "aws_ssm_parameter" "deploy" {
  for_each = var.settings
  name     = "${local.prefix}/${each.key}"
  type     = "String" # not secret: names and ids only
  value    = each.value
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
  region  = data.aws_region.current.region
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "ReadDeploySettings"
    actions   = ["ssm:GetParametersByPath", "ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${local.region}:${local.account}:parameter${local.prefix}", "arn:aws:ssm:${local.region}:${local.account}:parameter${local.prefix}/*"]
  }

  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # this API has no resource-level permissions
  }

  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages",
      "ecr:GetDownloadUrlForLayer", "ecr:DescribeImageScanFindings",
    ]
    resources = var.ecr_repository_arns
  }

  statement {
    sid       = "TaskDefinitions"
    actions   = ["ecs:RegisterTaskDefinition", "ecs:DescribeTaskDefinition", "ecs:ListTaskDefinitions"]
    resources = ["*"] # these APIs have no resource-level permissions
  }

  statement {
    sid       = "DeployServices"
    actions   = ["ecs:UpdateService", "ecs:DescribeServices"]
    resources = [for s in var.service_names : "arn:aws:ecs:${local.region}:${local.account}:service/${var.cluster_name}/${s}"]
  }

  statement {
    sid       = "RunMigrations"
    actions   = ["ecs:RunTask"]
    resources = ["arn:aws:ecs:${local.region}:${local.account}:task-definition/${var.migrate_family}:*"]
  }

  statement {
    sid       = "WatchTasks"
    actions   = ["ecs:DescribeTasks", "ecs:ListTasks", "ecs:DescribeClusters"]
    resources = ["*"] # read-only
  }

  statement {
    sid       = "HandRolesToEcs"
    actions   = ["iam:PassRole"]
    resources = var.pass_role_arns
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }

  statement {
    sid       = "PublishSite"
    actions   = ["s3:ListBucket"]
    resources = [var.site_bucket_arn]
  }

  statement {
    sid       = "PublishSiteObjects"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = ["${var.site_bucket_arn}/*"]
  }

  statement {
    sid       = "InvalidateCdn"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = [var.distribution_arn]
  }

  # Backup before migrate (ci/scripts/backup-db.sh). Managed: an RDS snapshot.
  dynamic "statement" {
    for_each = var.rds_identifier == "" ? [] : [1]
    content {
      sid     = "SnapshotDatabase"
      actions = ["rds:CreateDBSnapshot", "rds:AddTagsToResource"]
      resources = [
        "arn:aws:rds:${local.region}:${local.account}:db:${var.rds_identifier}",
        "arn:aws:rds:${local.region}:${local.account}:snapshot:${var.rds_identifier}-*",
      ]
    }
  }

  dynamic "statement" {
    for_each = var.rds_identifier == "" ? [] : [1]
    content {
      sid       = "WatchSnapshots"
      actions   = ["rds:DescribeDBSnapshots"]
      resources = ["*"]
    }
  }

  # Self-hosted: pg_dump on the data host through SSM Run Command, uploaded to the backups bucket.
  dynamic "statement" {
    for_each = var.data_host_instance_arn == "" ? [] : [1]
    content {
      sid     = "BackupThroughSsm"
      actions = ["ssm:SendCommand"]
      resources = [
        var.data_host_instance_arn,
        "arn:aws:ssm:${local.region}::document/AWS-RunShellScript",
      ]
    }
  }

  dynamic "statement" {
    for_each = var.data_host_instance_arn == "" ? [] : [1]
    content {
      sid       = "WatchSsmCommands"
      actions   = ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"]
      resources = ["*"]
    }
  }

  dynamic "statement" {
    for_each = var.backup_bucket_arn == "" ? [] : [1]
    content {
      sid       = "ListBackups"
      actions   = ["s3:ListBucket"]
      resources = [var.backup_bucket_arn]
    }
  }

  statement {
    sid       = "ReadMigrationLogs"
    actions   = ["logs:GetLogEvents", "logs:FilterLogEvents", "logs:DescribeLogStreams"]
    resources = ["${var.migrate_log_group_arn}:*"]
  }
}

resource "aws_iam_policy" "deploy" {
  name        = "${var.project}-${var.environment}-deploy"
  description = "Everything the Jenkins pipeline needs to deploy ${var.project} ${var.environment}"
  policy      = data.aws_iam_policy_document.deploy.json
}

resource "aws_iam_user" "jenkins" {
  name = "${var.project}-${var.environment}-jenkins"
  # Lets terraform destroy remove the user even though you created an access key for it by hand.
  force_destroy = var.force_destroy_user
}

resource "aws_iam_user_policy_attachment" "jenkins" {
  user       = aws_iam_user.jenkins.name
  policy_arn = aws_iam_policy.deploy.arn
}
