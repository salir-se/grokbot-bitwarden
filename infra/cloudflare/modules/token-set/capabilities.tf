# A capability is one job. The wrangler profile is the standing token for a
# deployment: Worker deploy, KV, D1, tail, observability, and zone routes.
# Account grants still apply to every Worker in the account. The zone policy
# is the isolation between salir.one and salir.se.

locals {
  capabilities = {
    deploy-worker = {
      purpose = "Deploy or roll back a Cloudflare Worker."
      grants  = ["account_settings_read", "workers_scripts_write"]
      note    = "Account scope can deploy any Worker in the account. Cloudflare has no per-script token scope."
    }
    manage-kv = {
      purpose = "Create a KV namespace and write its keys."
      grants  = ["workers_kv_storage_write"]
    }
    manage-d1 = {
      purpose = "Apply D1 migrations and run remote D1 statements."
      grants  = ["d1_write"]
    }
    read-logs = {
      purpose = "Read Worker tail logs."
      grants  = ["workers_tail_read"]
    }
    observe-workers = {
      purpose = "Update Workers Observability settings."
      grants  = ["workers_observability_write"]
    }
    write-worker-telemetry = {
      purpose = "Write Workers Observability telemetry."
      grants  = ["workers_observability_telemetry_write"]
    }
    attach-routes = {
      purpose = "Attach Worker routes on one zone."
      grants  = ["zone_read", "workers_routes_write"]
      note    = "Pin the zone id. A zone wildcard would grant this on every zone in the account."
    }
  }

  wrangler_capabilities = [
    "deploy-worker",
    "manage-kv",
    "manage-d1",
    "read-logs",
    "observe-workers",
    "write-worker-telemetry",
    "attach-routes",
  ]

  profiles = {
    wrangler = local.wrangler_capabilities
  }
}
