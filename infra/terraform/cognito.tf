# Amazon Cognito User Pool for PhaDinCafe staff / manager / admin authentication.
# Public self-registration is disabled: admins provision staff accounts via
# server-side AdminCreateUser (migrated from Supabase Edge Function).

resource "aws_cognito_user_pool" "staff" {
  name = "phadincafe-${var.environment}-staff"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  # Optional TOTP Authenticator App MFA (free; avoids SMS costs).
  mfa_configuration = "OPTIONAL"
  software_token_mfa_configuration {
    enabled = true
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "admin_only"
      priority = 1
    }
  }

  deletion_protection = var.environment == "production" ? "ACTIVE" : "INACTIVE"
}

# Server-side confidential client used exclusively by Cloudflare Workers (/api/auth/*).
# Browser never talks to Cognito directly; tokens stay in HttpOnly cookies.
resource "aws_cognito_user_pool_client" "workers_server" {
  name         = "phadincafe-${var.environment}-workers-server"
  user_pool_id = aws_cognito_user_pool.staff.id

  generate_secret = true

  explicit_auth_flows = [
    "ALLOW_ADMIN_USER_PASSWORD_AUTH",
    "ALLOW_USER_PASSWORD_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 7

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
