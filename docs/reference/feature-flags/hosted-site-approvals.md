# Website and account approvals

The [staging consent policy](../../adr/0045-hosted-fill-allowances-and-account-discovery.md) lets a Vault Owner approve one account on one exact website until disconnect. This works independently of the [mobile layout](pairing-page-v2.md).

Set the staging GitHub environment variable `HOSTED_SITE_APPROVALS_ENABLED` to `true` before promotion. The local staging publisher reads the same process variable. The [configuration registry](../../../.env.example.d/20-feature-flags.env) defaults to off. Production ignores the switch.

To roll back, set the variable to `false` and redeploy. Disconnect existing sessions to clear permissions in already loaded tabs. Verify the [acceptance scenarios](../../spec/05-user-stories-acceptance.md#us-64--approve-one-website-and-account-until-disconnect) and track removal or graduation in [issue 202](https://github.com/salir-se/grokbot-bitwarden/issues/202).
