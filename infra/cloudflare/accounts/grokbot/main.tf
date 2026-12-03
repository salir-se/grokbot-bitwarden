# Grokbot Wrangler tokens on the shared Cloudflare account. Staging is pinned
# to salir.one. Production is pinned to salir.se. Names start with [tofu] and
# grokbot- so they are not Salir's standing tokens.

locals {
  account_id = "d8b075b339931566e0dd70a5e11c5bac"

  # Literal expiry. Bump this in the same change as a rotation, then replace
  # the token. A computed timestamp would show a diff on every plan.
  deployments = {
    grokbot-staging = {
      domain     = "salir.one"
      zone_id    = "37393a3292e1546c43869ada21dc3fe2"
      profile    = "wrangler"
      expires_on = "2027-12-03T00:00:00Z"
    }
    grokbot-production = {
      domain     = "salir.se"
      zone_id    = "7bfbb006d7f4fe63408db203691f6d86"
      profile    = "wrangler"
      expires_on = "2027-12-03T00:00:00Z"
    }
  }
}

module "token_set" {
  source = "../../modules/token-set"

  account_id                   = local.account_id
  deployments                  = local.deployments
  d1_write_permission_group_id = var.d1_write_permission_group_id
}
