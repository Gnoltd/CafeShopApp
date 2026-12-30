variable "aws_region" {
  description = "Selected AWS Region for this project (confirm in AWS Settings > View all projects > Overview > Additional Info > Region)."
  type        = string
  default     = "ap-south-1"
}

variable "aws_profile" {
  description = "Local AWS CLI profile created via `aws login`."
  type        = string
  default     = "phadincafe"
}

variable "environment" {
  description = "Deployment environment name (staging or production)."
  type        = string
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be either 'staging' or 'production'."
  }
}

variable "db_instance_class" {
  description = "RDS PostgreSQL instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_engine_version" {
  description = "PostgreSQL engine version (verified available in ap-south-1)."
  type        = string
  default     = "17.12"
}

variable "db_allocated_storage" {
  description = "Initial RDS gp3 storage in GB."
  type        = number
  default     = 20
}

variable "db_name" {
  description = "Initial PostgreSQL database name."
  type        = string
  default     = "phadincafe"
}

variable "db_master_username" {
  description = "Master database username (avoid generic names like 'postgres' or 'admin')."
  type        = string
  default     = "phadin_admin"
}

variable "db_master_password" {
  description = "Master database password (supply via TF_VAR_db_master_password or local terraform.tfvars; never commit)."
  type        = string
  sensitive   = true
}

variable "db_allowed_cidrs" {
  description = "IPv4 CIDR blocks permitted to reach RDS port 5432 over TLS (Cloudflare egress / admin workstation IP). Never set 0.0.0.0/0 in production."
  type        = list(string)
  default     = []

  validation {
    condition     = length(var.db_allowed_cidrs) > 0
    error_message = "Provide at least one explicit CIDR in db_allowed_cidrs (do not leave unrestricted)."
  }
}

variable "budget_alert_email" {
  description = "Email address to receive AWS Budgets alerts ($1, $5, $15). Leave empty to skip creating budget resources."
  type        = string
  default     = ""
}
