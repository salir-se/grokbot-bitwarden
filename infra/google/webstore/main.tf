# Lets Release · 2c Publish Chrome extension act as one Google service account without a stored key.
# Runbook: docs/architecture/chrome-web-store-publishing.md

locals {
  owner       = "salir-se"
  repository  = "grokbot-bitwarden"
  environment = "chrome-web-store"

  # GitHub's permanent ID: a renamed or recreated repository does not inherit access.
  repository_id = "1480361926"
}

resource "google_project_service" "api" {
  for_each = toset([
    "chromewebstore.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
  ])

  service            = each.value
  disable_on_destroy = false
}

# Needs no project roles. The store dashboard grants it access to the publisher.
resource "google_service_account" "publisher" {
  account_id   = "gbb-webstore"
  display_name = "GBB Chrome Web Store publishing"

  depends_on = [google_project_service.api]
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "gbb-github"
  display_name              = "GBB GitHub Actions"

  depends_on = [google_project_service.api]
}

# Accepts only runs on a v* tag of this repository.
resource "google_iam_workload_identity_pool_provider" "release_tags" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "release-tags"
  display_name                       = "GBB release tags"

  attribute_mapping = {
    "google.subject"        = "assertion.sub"
    "attribute.environment" = "assertion.environment"
  }
  attribute_condition = "assertion.repository_id == '${local.repository_id}' && assertion.ref.startsWith('refs/tags/v')"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Of those runs, only a job in the protected environment may act as the publishing account.
resource "google_service_account_iam_member" "release_job" {
  service_account_id = google_service_account.publisher.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.environment/${local.environment}"
}

resource "github_repository_environment" "store" {
  repository  = local.repository
  environment = local.environment

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "release_tags" {
  repository  = local.repository
  environment = github_repository_environment.store.environment
  tag_pattern = "v*"
}

resource "github_actions_environment_variable" "store" {
  for_each = {
    CWS_PUBLISHER_ID      = var.publisher_id
    CWS_SERVICE_ACCOUNT   = google_service_account.publisher.email
    CWS_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.release_tags.name
  }

  repository    = local.repository
  environment   = github_repository_environment.store.environment
  variable_name = each.key
  value         = each.value
}

output "service_account" {
  description = "Add this email address under Publisher > Settings > Service account in the Chrome Web Store dashboard"
  value       = google_service_account.publisher.email
}
