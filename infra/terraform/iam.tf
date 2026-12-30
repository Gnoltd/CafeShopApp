# Least-privilege machine policy for Cloudflare Workers to call AWS Cognito
# via SigV4 (`aws4fetch`). Scoped strictly to the single staff User Pool ARN.
#
# Validated with AWS IAM Access Analyzer (`aws accessanalyzer validate-policy`,
# `--policy-type IDENTITY_POLICY`, `--region ap-south-1`, profile `phadincafe`):
# Result: 0 findings (`{"findings": []}`) on 2026-12-30. Re-validate after any edit.

data "aws_iam_policy_document" "workers_cognito_admin" {
  statement {
    sid    = "CognitoStaffLifecycleAndAuth"
    effect = "Allow"
    actions = [
      "cognito-idp:AdminInitiateAuth",
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:AdminGetUser",
      "cognito-idp:AdminDisableUser",
      "cognito-idp:AdminEnableUser",
      "cognito-idp:AdminUserGlobalSignOut",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:ListUsers",
    ]
    resources = [
      aws_cognito_user_pool.staff.arn,
    ]
  }
}

resource "aws_iam_policy" "workers_cognito_admin" {
  name        = "phadincafe-${var.environment}-workers-cognito"
  description = "Least-privilege Cognito User Pool access for PhaDinCafe Cloudflare Workers"
  policy      = data.aws_iam_policy_document.workers_cognito_admin.json
}

# Machine credential principal for external Cloudflare Workers (non-AWS runtime).
# Do NOT use this for human team members; rotate access keys regularly and store
# only in Cloudflare Worker secrets (`wrangler secret put`).
resource "aws_iam_user" "workers_service" {
  name = "phadincafe-${var.environment}-workers-svc"
  path = "/service/"
}

resource "aws_iam_user_policy_attachment" "workers_cognito_admin" {
  user       = aws_iam_user.workers_service.name
  policy_arn = aws_iam_policy.workers_cognito_admin.arn
}
