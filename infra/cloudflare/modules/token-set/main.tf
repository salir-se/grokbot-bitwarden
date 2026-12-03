terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.7"
    }
  }
}

locals {
  deployment_grant_keys = {
    for name, deployment in var.deployments :
    name => distinct(flatten([
      for capability in local.profiles[deployment.profile] : local.capabilities[capability].grants
    ]))
  }

  deployment_account_grant_ids = {
    for name, keys in local.deployment_grant_keys :
    name => [for key in keys : local.grants[key].id if local.grants[key].scope == "account"]
  }

  deployment_zone_grant_ids = {
    for name, keys in local.deployment_grant_keys :
    name => [for key in keys : local.grants[key].id if local.grants[key].scope == "zone"]
  }
}

# Creates the standing token. Cloudflare returns the secret value only on
# create or replace, and OpenTofu keeps that value in state. State is encrypted
# and gitignored. scripts/cf-token-seal.ts copies a new value into the root
# SOPS file. A later plan that only edits policies leaves the value empty, and
# the seal step then keeps the existing SOPS file.

resource "cloudflare_account_token" "standing" {
  for_each = var.deployments

  account_id = var.account_id
  name       = "[tofu] ${each.key} - ${each.value.domain} - standing"
  expires_on = each.value.expires_on

  policies = concat(
    length(local.deployment_account_grant_ids[each.key]) == 0 ? [] : [
      {
        effect            = "allow"
        permission_groups = [for id in local.deployment_account_grant_ids[each.key] : { id = id }]
        resources = jsonencode({
          "com.cloudflare.api.account.${var.account_id}" = "*"
        })
      },
    ],
    length(local.deployment_zone_grant_ids[each.key]) == 0 ? [] : [
      {
        effect            = "allow"
        permission_groups = [for id in local.deployment_zone_grant_ids[each.key] : { id = id }]
        resources = jsonencode({
          "com.cloudflare.api.account.zone.${each.value.zone_id}" = "*"
        })
      },
    ],
  )

  lifecycle {
    precondition {
      condition     = can(regex("^[0-9a-f]{32}$", each.value.zone_id))
      error_message = "deployment '${each.key}' zone_id must be a concrete 32-hex zone id, never a wildcard."
    }
    precondition {
      condition     = each.value.zone_id != "zone.*"
      error_message = "deployment '${each.key}' must not use a zone wildcard."
    }
  }
}
