terraform {
  required_version = "~> 1.10"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.7"
    }
  }
}

# The token that runs tofu holds API Tokens write and nothing else. It is not
# one of the Wrangler tokens this root creates.
provider "cloudflare" {
  api_token = var.cloudflare_token_admin
}

variable "cloudflare_token_admin" {
  description = "CLOUDFLARE_MASTER_API_TOKEN from .env.global.enc.json, passed as TF_VAR_cloudflare_token_admin. Never written to a tfvars file."
  type        = string
  sensitive   = true
}

variable "d1_write_permission_group_id" {
  description = "D1 Write permission group id resolved by the mise tofu task."
  type        = string
}
