# Local encrypted state. The mise tofu task refuses to run without
# TFSTATE_ENCRYPTION_PASSPHRASE, so the token value Cloudflare returns on
# create is not stored as plaintext. This key is not Salir's R2 state key.
terraform {
  backend "local" {
    path = "../../../../.secrets/cloudflare-tokens.tfstate"
  }
}
