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
  region = "sa-east-1"
}

module "br_staging" {
  source             = "../../modules/regional-stack"
  environment        = "staging"
  country_code       = "br"
  aws_region         = "sa-east-1"
  vpc_cidr           = "10.20.0.0/16"
  availability_zones = ["sa-east-1a", "sa-east-1b"]
  multi_az_db        = true
  db_instance_class  = "db.t4g.small"
  api_min_tasks      = 2
  api_max_tasks      = 4
  monthly_budget_limit_usd = 250
}
