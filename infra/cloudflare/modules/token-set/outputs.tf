output "token_values" {
  description = "Secret values present after create or replace. Seal them. Do not print this output."
  sensitive   = true
  value = {
    for name, token in cloudflare_account_token.standing : name => token.value
  }
}

output "standing_grants" {
  description = "Deployment name to the grant names that token should hold."
  value = {
    for name, keys in local.deployment_grant_keys : name => sort(keys)
  }
}

output "capabilities" {
  description = "Capability name to purpose and resolved permission-group ids."
  value = {
    for name, capability in local.capabilities : name => {
      purpose = capability.purpose
      note    = try(capability.note, null)
      account_permission_group_ids = [
        for key in capability.grants : local.grants[key].id if local.grants[key].scope == "account"
      ]
      zone_permission_group_ids = [
        for key in capability.grants : local.grants[key].id if local.grants[key].scope == "zone"
      ]
    }
  }
}
