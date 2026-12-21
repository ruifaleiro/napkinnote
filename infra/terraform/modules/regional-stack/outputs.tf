output "vpc_id" {
  value = aws_vpc.main.id
}

output "kms_key_arn" {
  value = aws_kms_key.regional.arn
}

output "postgres_endpoint" {
  value     = aws_db_instance.postgres.address
  sensitive = true
}

output "redis_primary_endpoint" {
  value     = aws_elasticache_replication_group.redis.primary_endpoint_address
  sensitive = true
}

output "quarantine_bucket_name" {
  value = aws_s3_bucket.media_quarantine.bucket
}

output "approved_bucket_name" {
  value = aws_s3_bucket.media_approved.bucket
}

output "jobs_queue_url" {
  value = aws_sqs_queue.jobs.url
}
