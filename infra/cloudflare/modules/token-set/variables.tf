# One module instantiation is one Cloudflare account. Staging and production
# are two deployments on that account, separated by zone, not two accounts.

variable "account_id" {
  description = "Cloudflare account every deployment mints a token against."
  type        = string
}

variable "d1_write_permission_group_id" {
  description = "Permission group id for D1 Write. The mise tofu task resolves it by name so the id is not guessed."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.d1_write_permission_group_id))
    error_message = "D1 Write permission group id must be 32 lowercase hex characters."
  }
}

variable "deployments" {
  description = "One standing Wrangler token per job. grokbot-staging and grokbot-production are the two jobs."
  type = map(object({
    domain     = string
    zone_id    = string
    profile    = string
    expires_on = string
  }))
}
