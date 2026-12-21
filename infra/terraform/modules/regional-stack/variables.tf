variable "environment" {
  description = "Ambiente isolado: dev | staging | prod"
  type        = string
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment deve ser dev, staging ou prod."
  }
}

variable "country_code" {
  description = "Território de residência de dados: br | us (sem replicação automática transfronteiriça)"
  type        = string
  validation {
    condition     = contains(["br", "us"], var.country_code)
    error_message = "country_code deve ser br ou us."
  }
}

variable "aws_region" {
  description = "Região AWS alvo (ex.: sa-east-1 para Brasil, us-east-1 para EUA)"
  type        = string
}

variable "vpc_cidr" {
  description = "Bloco CIDR exclusivo da VPC deste ambiente e país"
  type        = string
}

variable "availability_zones" {
  description = "Pelo menos 2 zonas de disponibilidade para Multi-AZ"
  type        = list(string)
  validation {
    condition     = length(var.availability_zones) >= 2
    error_message = "Exigido no mínimo 2 zonas de disponibilidade (Multi-AZ)."
  }
}

variable "multi_az_db" {
  description = "Habilitar RDS Multi-AZ (obrigatório em staging/prod)"
  type        = bool
  default     = true
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "api_min_tasks" {
  type    = number
  default = 2
}

variable "api_max_tasks" {
  description = "Limite superior rígido de autoscaling para contenção de custo e DoS"
  type        = number
  default     = 10
}

variable "monthly_budget_limit_usd" {
  description = "Teto mensal de alerta no AWS Budgets (USD)"
  type        = number
  default     = 350
}

variable "budget_alert_emails" {
  description = "Lista de e-mails para alertas de orçamento (definida pelo proprietário via tfvars)"
  type        = list(string)
  default     = []
}
