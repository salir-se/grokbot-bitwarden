terraform {
  required_version = "~> 1.10"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.13"
    }
  }

  # Holds identifiers only: this root creates no key, token or password.
  backend "local" {
    path = "../../../.secrets/webstore-identity.tfstate"
  }
}

# Signs in with `gcloud auth application-default login`.
provider "google" {
  project = var.project_id
}

# Signs in with GITHUB_TOKEN.
provider "github" {
  owner = local.owner
}

variable "project_id" {
  description = "Google Cloud project ID that will own the publishing account"
  type        = string
}

variable "publisher_id" {
  description = "Chrome Web Store publisher ID, from Publisher > Settings in the developer dashboard"
  type        = string
}
