output "rds_endpoint" {
  description = "RDS PostgreSQL hostname:port for Cloudflare Hyperdrive."
  value       = aws_db_instance.postgres.endpoint
}

output "rds_address" {
  description = "RDS PostgreSQL hostname."
  value       = aws_db_instance.postgres.address
}

output "rds_port" {
  description = "RDS PostgreSQL port."
  value       = aws_db_instance.postgres.port
}

output "rds_db_name" {
  description = "Initial PostgreSQL database name."
  value       = aws_db_instance.postgres.db_name
}

output "cognito_user_pool_id" {
  description = "AWS Cognito User Pool ID."
  value       = aws_cognito_user_pool.staff.id
}

output "cognito_user_pool_arn" {
  description = "AWS Cognito User Pool ARN."
  value       = aws_cognito_user_pool.staff.arn
}

output "cognito_app_client_id" {
  description = "Confidential Cognito App Client ID for Cloudflare Workers."
  value       = aws_cognito_user_pool_client.workers_server.id
}

output "cognito_app_client_secret" {
  description = "Confidential Cognito App Client Secret (store in Cloudflare Worker secrets)."
  value       = aws_cognito_user_pool_client.workers_server.client_secret
  sensitive   = true
}

output "cognito_jwks_uri" {
  description = "JWKS URL for verifying Cognito JWTs at the Edge."
  value       = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.staff.id}/.well-known/jwks.json"
}

output "workers_iam_policy_arn" {
  description = "ARN of the least-privilege Cognito policy attached to the Workers service credential."
  value       = aws_iam_policy.workers_cognito_admin.arn
}
