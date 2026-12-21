# Módulo regional isolado da Napkin Note (AWS — alternativa GCP documentada em PLANO_PROVISIONAMENTO_E_REVERSAO.md)
# Invariantes de segurança e residência (§5):
# - Isolamento total por ambiente (dev/staging/prod) e país (br/us).
# - ZERO replicação transfronteiriça automática de banco ou objetos.
# - Buckets de mídia 100% privados (quarentena com descarte rápido + aprovados com acesso temporário assinado).
# - Criptografia KMS regional para RDS, Redis, SQS, S3 e Secrets Manager.

locals {
  name_prefix = "napkin-${var.environment}-${var.country_code}"
  common_tags = {
    Project     = "napkin-note"
    Environment = var.environment
    Country     = upper(var.country_code)
    ManagedBy   = "terraform"
    DataBorder  = "strict-regional-no-cross-border-replication"
  }
}

# 1. Chave KMS regional exclusiva (sem multi-region para impedir cópia involuntária entre países)
resource "aws_kms_key" "regional" {
  description             = "Chave KMS regional ${local.name_prefix} (sem replicação transfronteiriça)"
  deletion_window_in_days = 30
  enable_key_rotation     = true
  multi_region            = false
  tags                    = local.common_tags
}

resource "aws_kms_alias" "regional" {
  name          = "alias/${local.name_prefix}"
  target_key_id = aws_kms_key.regional.key_id
}

# 2. Rede Privada Multi-AZ
resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags                 = merge(local.common_tags, { Name = "${local.name_prefix}-vpc" })
}

resource "aws_subnet" "public" {
  count                   = length(var.availability_zones)
  vpc_id                  = aws_vpc.main.id
  cidr_block              = cidrsubnet(var.vpc_cidr, 4, count.index)
  availability_zone       = var.availability_zones[count.index]
  map_public_ip_on_launch = false
  tags                    = merge(local.common_tags, { Name = "${local.name_prefix}-pub-${count.index}" })
}

resource "aws_subnet" "private_app" {
  count             = length(var.availability_zones)
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 4, count.index + 4)
  availability_zone = var.availability_zones[count.index]
  tags              = merge(local.common_tags, { Name = "${local.name_prefix}-app-${count.index}" })
}

resource "aws_subnet" "private_data" {
  count             = length(var.availability_zones)
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 4, count.index + 8)
  availability_zone = var.availability_zones[count.index]
  tags              = merge(local.common_tags, { Name = "${local.name_prefix}-data-${count.index}" })
}

# 3. Grupos de Segurança com limites estritos de entrada e saída
resource "aws_security_group" "alb" {
  name        = "${local.name_prefix}-alb-sg"
  description = "Entrada exclusivamente HTTPS 443 na borda"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 3000
    to_port     = 3100
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  tags = local.common_tags
}

resource "aws_security_group" "data" {
  name        = "${local.name_prefix}-data-sg"
  description = "Acesso ao PostgreSQL e Redis somente a partir das sub-redes privadas de aplicação"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [for s in aws_subnet.private_app : s.cidr_block]
  }

  ingress {
    from_port   = 6379
    to_port     = 6379
    protocol    = "tcp"
    cidr_blocks = [for s in aws_subnet.private_app : s.cidr_block]
  }
  tags = local.common_tags
}

# 4. Proteção de borda WAFv2 com rate limiting
resource "aws_wafv2_web_acl" "edge" {
  name        = "${local.name_prefix}-waf"
  scope       = "REGIONAL"
  description = "Proteção de borda e rate limit para API e Painel Admin"

  default_action {
    allow {}
  }

  rule {
    name     = "rate-limit-per-ip"
    priority = 1
    action {
      block {}
    }
    statement {
      rate_based_statement {
        limit              = 600
        aggregate_key_type = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${local.name_prefix}-rate-limit"
      sampled_requests_enabled   = false # Evita amostrar payloads desnecessariamente
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${local.name_prefix}-waf"
    sampled_requests_enabled   = false
  }
  tags = local.common_tags
}

# 5. PostgreSQL 16 gerenciado Multi-AZ (fonte de verdade de contas, bloqueios, laços e auditoria)
resource "aws_db_subnet_group" "postgres" {
  name       = "${local.name_prefix}-pg-subnets"
  subnet_ids = aws_subnet.private_data[*].id
  tags       = local.common_tags
}

resource "aws_db_instance" "postgres" {
  identifier                  = "${local.name_prefix}-pg"
  engine                      = "postgres"
  engine_version              = "16.4"
  instance_class              = var.db_instance_class
  allocated_storage           = 50
  max_allocated_storage       = 250
  storage_encrypted           = true
  kms_key_id                  = aws_kms_key.regional.arn
  multi_az                    = var.multi_az_db
  publicly_accessible         = false
  db_subnet_group_name        = aws_db_subnet_group.postgres.name
  vpc_security_group_ids      = [aws_security_group.data.id]
  db_name                     = "napkin_note"
  username                    = "napkin_admin"
  manage_master_user_password = true # Credencial gerenciada e rotacionada via Secrets Manager
  backup_retention_period     = var.environment == "prod" ? 30 : 7
  deletion_protection         = var.environment == "prod"
  skip_final_snapshot         = var.environment != "prod"
  auto_minor_version_upgrade  = true
  tags                        = local.common_tags
}

# 6. Redis Multi-AZ exclusivamente para presença efêmera com TTL e rate limit
resource "aws_elasticache_subnet_group" "redis" {
  name       = "${local.name_prefix}-redis-subnets"
  subnet_ids = aws_subnet.private_data[*].id
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = "${local.name_prefix}-redis"
  description                = "Presença efêmera TTL (NUNCA fonte de verdade de bloqueios)"
  engine                     = "redis"
  node_type                  = var.redis_node_type
  num_cache_clusters         = var.multi_az_db ? 2 : 1
  automatic_failover_enabled = var.multi_az_db
  multi_az_enabled           = var.multi_az_db
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  kms_key_id                 = aws_kms_key.regional.arn
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.data.id]
  snapshot_retention_limit   = 0 # Presença é estritamente efêmera; não snapshoteia sessões temporárias
  tags                       = local.common_tags
}

# 7. Fila durável + DLQ (mídia, DSARs, notificações — NUNCA corpo de recados temporários)
resource "aws_sqs_queue" "dlq" {
  name                      = "${local.name_prefix}-jobs-dlq"
  kms_master_key_id         = aws_kms_key.regional.id
  message_retention_seconds = 1209600
  tags                      = local.common_tags
}

resource "aws_sqs_queue" "jobs" {
  name                       = "${local.name_prefix}-jobs"
  kms_master_key_id          = aws_kms_key.regional.id
  visibility_timeout_seconds = 60
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = 5
  })
  tags = local.common_tags
}

# 8. Buckets S3 privados (Quarentena e Aprovados) com bloqueio público total e SSE-KMS
resource "aws_s3_bucket" "media_quarantine" {
  bucket = "${local.name_prefix}-media-quarantine"
  tags   = local.common_tags
}

resource "aws_s3_bucket_public_access_block" "media_quarantine" {
  bucket                  = aws_s3_bucket.media_quarantine.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media_quarantine" {
  bucket = aws_s3_bucket.media_quarantine.id
  rule {
    apply_server_side_encryption_by_default {
      kms_master_key_id = aws_kms_key.regional.arn
      sse_algorithm     = "aws:kms"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "media_quarantine" {
  bucket = aws_s3_bucket.media_quarantine.id
  rule {
    id     = "purge-quarantine-after-72h"
    status = "Enabled"
    expiration {
      days = 3
    }
  }
}

resource "aws_s3_bucket" "media_approved" {
  bucket = "${local.name_prefix}-media-approved"
  tags   = local.common_tags
}

resource "aws_s3_bucket_public_access_block" "media_approved" {
  bucket                  = aws_s3_bucket.media_approved.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media_approved" {
  bucket = aws_s3_bucket.media_approved.id
  rule {
    apply_server_side_encryption_by_default {
      kms_master_key_id = aws_kms_key.regional.arn
      sse_algorithm     = "aws:kms"
    }
  }
}

# 9. Segredo de assinatura Ed25519 gerenciado (valor populado fora do Terraform via rotação)
resource "aws_secretsmanager_secret" "ed25519_signing" {
  name                    = "${local.name_prefix}/auth-ed25519-signing"
  kms_key_id              = aws_kms_key.regional.arn
  recovery_window_in_days = 14
  tags                    = local.common_tags
}

# 10. Orçamento mensal e alertas automáticos
resource "aws_budgets_budget" "monthly" {
  count        = length(var.budget_alert_emails) > 0 ? 1 : 0
  name         = "${local.name_prefix}-monthly-budget"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.budget_alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.budget_alert_emails
  }
}
