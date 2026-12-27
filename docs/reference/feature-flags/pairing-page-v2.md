# Mobile access page v2

The companion Worker selects the new phone layout with `PAIRING_PAGE_V2_ENABLED`. The [configuration registry](../../../.env.example.d/20-feature-flags.env) and [runtime validator](../../../packages/common/src/config.ts) default it to false. Only explicit `true` enables it. A missing or malformed Worker value keeps v1.

For a deployment, set the GitHub environment variable of the same name for the intended environment before promotion. The local staging publisher reads the process variable. For local Wrangler development use `--var PAIRING_PAGE_V2_ENABLED:true`. Roll back by setting it to false and redeploying. Existing tabs retain their layout until refresh. Refresh locks local vault access.

The page checks the existing 640 CSS pixel phone breakpoint at load so rotating a phone never rebuilds an active form. The switch changes presentation only. It adds no persistent website trust, automatic submission or new credential storage. The dashboard uses the tab's existing sanitized observations and groups updates by request. Separate requests stay separate. See the [acceptance criteria](../../spec/05-user-stories-acceptance.md#us-63--monitor-and-control-browser-access-on-a-phone).

Validate real phone usability, consent, stop and rollback before removing either layout. [Track graduation or removal in issue 202](https://github.com/salir-se/grokbot-bitwarden/issues/202).

See the separate [website approval rollout](hosted-site-approvals.md) for consent across requests.
