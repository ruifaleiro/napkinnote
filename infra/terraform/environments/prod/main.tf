# PRODUÇÃO — PROVISIONAMENTO BLOQUEADO ATÉ AUTORIZAÇÃO EXPLÍCITA DO PROPRIETÁRIO E GATES DE CONFORMIDADE
# Brasil (sa-east-1) e EUA (us-east-1) são pilhas completamente independentes, sem replicação transfronteiriça.

terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
  }
}

provider "aws" {
  alias  = "br"
  region = "sa-east-1"
}

provider "aws" {
  alias  = "us"
  region = "us-east-1"
}

variable "enable_br_prod" {
  type    = bool
  default = false # Requer aprovação explícita + validação jurídica BR
}

variable "enable_us_prod" {
  type    = bool
  default = false # Requer aprovação explícita + validação jurídica EUA por estado
}

module "br_prod" {
  count              = var.enable_br_prod ? 1 : 0
  providers          = { aws = aws.br }
  source             = "../../modules/regional-stack"
  environment        = "prod"
  country_code       = "br"
  aws_region         = "sa-east-1"
  vpc_cidr           = "10.30.0.0/16"
  availability_zones = ["sa-east-1a", "sa-east-1b", "sa-east-1c"]
  multi_az_db        = true
  db_instance_class  = "db.t4g.medium"
  api_min_tasks      = 2
  api_max_tasks      = 12
  monthly_budget_limit_usd = 600
}

module "us_prod" {
  count              = var.enable_us_prod ? 1 : 0
  providers          = { aws = aws.us }
  source             = "../../modules/regional-stack"
  environment        = "prod"
  country_code       = "us"
  aws_region         = "us-east-1"
  vpc_cidr           = "10.40.0.0/16"
  availability_zones = ["us-east-1a", "us-east-1b", "us-east-1c"]
  multi_az_db        = true
  db_instance_class  = "db.t4g.medium"
  api_min_tasks      = 2
  api_max_tasks      = 12
  monthly_budget_limit_usd = 600
}
