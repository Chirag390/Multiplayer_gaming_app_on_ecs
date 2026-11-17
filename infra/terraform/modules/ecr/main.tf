# One private repository per image. Tags are immutable: a tag is a git commit SHA, and once
# pushed it can never point at different code, which is what makes "deploy abc123" and
# "roll back to abc123" mean something.

resource "aws_ecr_repository" "this" {
  for_each             = toset(var.repositories)
  name                 = "${var.project}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.force_delete # dev only: lets terraform destroy remove repositories that hold images

  image_scanning_configuration {
    scan_on_push = true # basic vulnerability scan by AWS on every push, in addition to Trivy in the pipeline
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

# Keep the newest 20 images; older ones are deleted automatically (storage costs money).
resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 20 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}
