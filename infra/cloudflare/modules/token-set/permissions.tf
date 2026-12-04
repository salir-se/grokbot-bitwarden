# Atomic Cloudflare permission groups this repo's Wrangler tokens need.
# Ids other than D1 Write are the groups Salir cross-checked on 2026-07-27.
# D1 Write is supplied at plan time because this file does not guess that id.
# A grant without a why does not belong here.

locals {
  grants = {
    workers_scripts_write = {
      id    = "e086da7e2179491d91ee5f35b3ca210a"
      scope = "account"
      why   = "wrangler deploy, Durable Object migrations, and wrangler secret put."
    }
    workers_kv_storage_write = {
      id    = "f7f0eda5697f475c90846e879bab8666"
      scope = "account"
      why   = "create the STATUS_KV namespace and write its keys."
    }
    d1_write = {
      id    = var.d1_write_permission_group_id
      scope = "account"
      why   = "wrangler d1 migrations apply and remote d1 execute."
    }
    workers_tail_read = {
      id    = "05880cd1bdc24d8bae0be2136972816b"
      scope = "account"
      why   = "read Worker tail logs during incident review."
    }
    account_settings_read = {
      id    = "c1fde68c7bcc44588cbb6ddbc16d6480"
      scope = "account"
      why   = "wrangler resolves the account before any other call."
    }
    workers_observability_write = {
      id    = "82c075da3f4647a2a03becd0fe240f8a"
      scope = "account"
      why   = "packages/ap-relay and packages/mcp-plugin enable [observability]."
    }
    workers_observability_telemetry_write = {
      id    = "29c629fb7b5e4c408ca0f7b545724fcc"
      scope = "account"
      why   = "Workers Observability telemetry sibling required with observability write."
    }
    zone_read = {
      id    = "c8fed203ed3043cba015a93ad1616f1f"
      scope = "zone"
      why   = "resolve the one zone this token is pinned to."
    }
    workers_routes_write = {
      id    = "28f4b596e7d643029c524985477ae49a"
      scope = "zone"
      why   = "attach Worker routes on that zone only."
    }
  }
}
