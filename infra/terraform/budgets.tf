# Monthly cost guardrails ($1, $5, $15) — monitoring-only budgets are free.
# Created when `budget_alert_email` is set.

locals {
  budget_thresholds_usd = var.budget_alert_email != "" ? {
    "1usd"  = "1"
    "5usd"  = "5"
    "15usd" = "15"
  } : {}
}

resource "aws_budgets_budget" "monthly_guardrail" {
  for_each = local.budget_thresholds_usd

  name         = "phadincafe-monthly-${each.key}"
  budget_type  = "COST"
  limit_amount = each.value
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_alert_email]
  }
}
