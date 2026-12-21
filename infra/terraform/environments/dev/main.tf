terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
  }
  # Estado remoto protegido — configurar bucket e lock table após aprovação do proprietário
  # backend "s3" {
  #   bucket         = "napkin-note-tfstate-dev-br"
  #   key            = "dev/br/terraform.tfstate"
  #   region         = "sa-east-1"
  #   encrypt        = true
  #   dynamodb_table = "napkin-note-tflocks"
  # }
}

provider "aws" {
  region = "sa-east-1"
}

module "br_dev" {
  source             = "../../modules/regional-stack"
  environment        = "dev"
  country_code       = "br"
  aws_region         = "sa-east-1"
  vpc_cidr           = "10.10.0.0/16"
  availability_zones = ["sa-east-1a", "sa-east-1b"]
  multi_az_db        = false
  db_instance_class  = "db.t4g.micro"
  api_min_tasks      = 1
  api_max_tasks      = 2
  monthly_budget_limit_usd = 120
}
