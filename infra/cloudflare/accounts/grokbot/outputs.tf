output "token_values" {
  description = "Passthrough of the created token values. mise run tofu -- apply seals these and does not print them."
  sensitive   = true
  value       = module.token_set.token_values
}

output "standing_grants" {
  description = "Deployment name to grant names. Safe to print. Contains no token values."
  value       = module.token_set.standing_grants
}

output "account_id" {
  description = "Cloudflare account the tokens are created in."
  value       = local.account_id
}

output "zone_ids" {
  description = "Deployment name to the concrete zone id that token is pinned to."
  value       = { for name, deployment in local.deployments : name => deployment.zone_id }
}
