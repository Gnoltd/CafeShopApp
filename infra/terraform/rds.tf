# RDS PostgreSQL in the project's selected Region (single-AZ for cost efficiency).
# Uses the project's default VPC to avoid NAT Gateway hourly costs (~$32/mo) while
# enforcing TLS (rds.force_ssl = 1), storage encryption, and explicit SG CIDRs.

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

resource "aws_db_subnet_group" "postgres" {
  name        = "phadincafe-${var.environment}-pg-subnets"
  description = "Subnet group for PhaDinCafe PostgreSQL (${var.environment})"
  subnet_ids  = data.aws_subnets.default.ids
}

resource "aws_security_group" "postgres" {
  name        = "phadincafe-${var.environment}-pg-sg"
  description = "Restrict PostgreSQL TLS ingress to explicit CIDRs (Hyperdrive / admin)"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "PostgreSQL over TLS from allowed CIDRs"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = var.db_allowed_cidrs
  }

  egress {
    description = "Allow outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_db_parameter_group" "postgres17" {
  name        = "phadincafe-${var.environment}-pg17"
  family      = "postgres17"
  description = "Enforce TLS and safe defaults for PhaDinCafe PostgreSQL"

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "aws_db_instance" "postgres" {
  identifier = "phadincafe-${var.environment}-pg"

  engine         = "postgres"
  engine_version = var.db_engine_version
  instance_class = var.db_instance_class

  allocated_storage     = var.db_allocated_storage
  max_allocated_storage = 50
  storage_type          = "gp3"
  storage_encrypted     = true

  db_name  = var.db_name
  username = var.db_master_username
  password = var.db_master_password

  db_subnet_group_name   = aws_db_subnet_group.postgres.name
  vpc_security_group_ids = [aws_security_group.postgres.id]
  parameter_group_name   = aws_db_parameter_group.postgres17.name

  # Hyperdrive connects over the public internet using TLS (rds.force_ssl=1)
  # and strict security-group CIDR allowlisting.
  publicly_accessible = true
  multi_az            = false

  backup_retention_period   = 7
  backup_window             = "19:00-20:00"
  maintenance_window        = "sun:20:30-sun:21:30"
  auto_minor_version_upgrade = true

  deletion_protection       = var.environment == "production"
  skip_final_snapshot       = var.environment != "production"
  final_snapshot_identifier = var.environment == "production" ? "phadincafe-${var.environment}-pg-final" : null
}
