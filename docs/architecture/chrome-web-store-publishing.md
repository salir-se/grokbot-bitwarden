# Chrome Web Store publishing

[Release tags](release-candidates.md#release-tags) · [ADR-053](../adr/0053-chrome-web-store-delivery-from-release-tags.md) · [Workflow](../../.github/workflows/webstore-release.yml) · [Store listing](https://chromewebstore.google.com/detail/grok-bot-bitwarden-receiv/nnladafkbldkdndnelahofmgkdcldipd)

Every release tag delivers the Chrome receiver to its existing store item. Google reviews it, and it goes live on approval.

```mermaid
flowchart TD
  tag[Release · 0 creates a tag] --> verify[Verify the tagged source]
  verify --> pack[Package the ZIP and receipt without store access]
  pack --> compare{Newer than the store?}
  compare -->|no| done[Finish without changes]
  compare -->|yes| submit[Upload and submit for review]
  compare -->|older version still in review| stop[Fail and ask for a later retry]
  submit --> google[Google approves and publishes]
```

## Release a new receiver

1. Raise `version` in `packages/browser-receiver/package.json` and its entry in `bun.lock`. A new root release version alone does not send a new receiver.
2. If permissions or data use changed, update the [privacy policy](../receiver-privacy.md) and the dashboard's privacy answers first. Chrome can disable an updated extension until each user accepts new permissions.
3. Create the tag with [**Release · 0 Create tag**](release-candidates.md#procedure). It starts **Release · 2c Publish Chrome extension**.
4. Read the run summary. It says whether the version was submitted or why nothing was sent.

The API updates an existing item only. Store text, screenshots, visibility and privacy answers stay in the [dashboard](https://chrome.google.com/webstore/devconsole). After changing visibility there, publish once by hand before CI can publish again.

## Set it up once

[OpenTofu](../../infra/google/webstore/main.tf) creates the Google service account, its trust in this repository's release tags, and the protected GitHub environment with its three variables. It creates no key. mise installs `tofu` and `gcloud`.

You need:

- A Google account that can create a project. A separate project keeps the publishing account apart from other work.
- Admin access to this GitHub repository.
- The publisher ID from **Publisher → Settings** in the [store dashboard](https://chrome.google.com/webstore/devconsole).

1. Create the project. Replace `PROJECT_ID` here and below with 6 to 30 lowercase letters, digits or hyphens. It must be unique across Google Cloud. To use an existing project, sign in and skip the second command.

   ```bash
   gcloud auth login
   ```

   ```bash
   gcloud projects create PROJECT_ID --name="GBB Chrome Web Store"
   ```

2. Turn on the two APIs OpenTofu needs to read the project. It enables the rest.

   ```bash
   gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com --project=PROJECT_ID
   ```

3. Let OpenTofu use your Google sign-in.

   ```bash
   gcloud auth application-default login --project=PROJECT_ID
   ```

4. Prepare OpenTofu.

   ```bash
   tofu -chdir=infra/google/webstore init
   ```

5. Review the plan and apply it. It asks for the project ID and publisher ID. This example takes the GitHub token from a signed-in `gh`.

   ```bash
   GITHUB_TOKEN="$(gh auth token)" tofu -chdir=infra/google/webstore apply
   ```

6. In the store dashboard, open **Publisher → Settings → Service account** and add the `service_account` email address that the last step printed. A publisher can have only one service account. Google offers no API for this step.

Only a run on a `v*` tag, in the `chrome-web-store` environment, can use the account. Trust is bound to the repository's permanent GitHub ID, so a renamed or recreated repository does not inherit access. To approve each submission yourself, add a required reviewer to that environment in GitHub.

State is the gitignored file `.secrets/webstore-identity.tfstate`. It holds identifiers and no secrets. Keep it, because a second machine without it would try to create everything again.

The first real run has to confirm this setup. Local tests use stand-ins for Google and GitHub.

## When a run fails

| Message | What to do |
| --- | --- |
| `CWS_… is missing or malformed` | Finish the setup above, then retry |
| `… is still in review` | Wait for Google, then retry. To send the newer version sooner, cancel the review in the dashboard first |
| `… is approved and waiting to be published` | Publish or discard it in the dashboard, then retry |
| `… was rejected` or `… was cancelled` | Fix the cause, raise the receiver version and create a new release |
| `The listing was taken down` | Follow Google's notice in the dashboard |
| `GitHub identity`, `Google identity exchange` or `Service account access failed` | Run `tofu -chdir=infra/google/webstore plan` to find a difference from the setup above |
| `Store status failed: 403` | Check the service account under **Publisher → Settings** and `CWS_PUBLISHER_ID` |

To retry, run the workflow on the same tag:

```bash
gh workflow run webstore-release.yml --ref v0.1.0-rc.4
```

To withdraw a bad version, raise the receiver version on the last good code and release it. The store does not accept a lower version.

## Upload by hand

Use this if CI cannot run. From a clean checkout of the release tag, give the highest version already uploaded:

```bash
bun sites/gbb/store-receiver.ts --previous 0.2.0
```

Upload the ZIP from `.output/store-receiver/` in the dashboard.
