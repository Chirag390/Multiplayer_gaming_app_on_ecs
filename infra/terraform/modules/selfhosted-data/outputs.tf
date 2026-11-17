# Shaped like the rds and redis modules' outputs, so the rest of the environment does not care
# which data store it got.
output "address" {
  value = aws_instance.host.private_ip
}

output "port" {
  value = 5432
}

output "db_name" {
  value = var.db_name
}

output "username" {
  value = var.db_username
}

output "password" {
  value     = random_password.db.result
  sensitive = true
}

output "redis_endpoint" {
  value = aws_instance.host.private_ip
}

output "redis_password" {
  value     = random_password.redis.result
  sensitive = true
}

output "instance_id" {
  value = aws_instance.host.id
}

output "instance_arn" {
  value = aws_instance.host.arn
}

output "backup_bucket" {
  value = aws_s3_bucket.backups.bucket
}

output "backup_bucket_arn" {
  value = aws_s3_bucket.backups.arn
}
