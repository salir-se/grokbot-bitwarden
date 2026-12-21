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

You need the store publisher account and a Google Cloud project. Nothing here creates a key.

1. In Google Cloud, enable the APIs and create an account for publishing. It needs no project roles.

   ```bash
   gcloud services enable chromewebstore.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
   ```

   ```bash
   gcloud iam service-accounts create gbb-webstore --display-name="GBB Chrome Web Store publishing"
   ```

2. Trust this repository's release tags. `1480361926` is the repository's permanent GitHub ID, so a renamed or recreated repository does not inherit access.

   ```bash
   gcloud iam workload-identity-pools create github --location=global
   ```

   ```bash
   gcloud iam workload-identity-pools providers create-oidc gbb \
     --location=global --workload-identity-pool=github \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.environment=assertion.environment" \
     --attribute-condition="assertion.repository_id=='1480361926' && assertion.ref.startsWith('refs/tags/v')"
   ```

3. Let only the `chrome-web-store` environment use the account. Replace `PROJECT_ID` and `PROJECT_NUMBER`.

   ```bash
   gcloud iam service-accounts add-iam-policy-binding \
     gbb-webstore@PROJECT_ID.iam.gserviceaccount.com \
     --role=roles/iam.workloadIdentityUser \
     --member="principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.environment/chrome-web-store"
   ```

4. In the store dashboard, open **Account** and add the service account's email address. A publisher can have only one service account.
5. In GitHub, open **Settings → Environments** and create `chrome-web-store`. Under **Deployment branches and tags**, allow only tags matching `v*`. Add a required reviewer if you want to approve each submission.
6. Add these environment **variables**. They are identifiers, not secrets.

   | Variable | Value |
   | --- | --- |
   | `CWS_PUBLISHER_ID` | The publisher ID from **Publisher → Settings** in the store dashboard |
   | `CWS_SERVICE_ACCOUNT` | `gbb-webstore@PROJECT_ID.iam.gserviceaccount.com` |
   | `CWS_IDENTITY_PROVIDER` | `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/gbb` |

The first real run has to confirm this setup. Local tests use a stand-in for Google's services.

## When a run fails

| Message | What to do |
| --- | --- |
| `CWS_… is missing or malformed` | Finish the setup above, then retry |
| `… is still in review` | Wait for Google, then retry. To send the newer version sooner, cancel the review in the dashboard first |
| `… is approved and waiting to be published` | Publish or discard it in the dashboard, then retry |
| `… was rejected` or `… was cancelled` | Fix the cause, raise the receiver version and create a new release |
| `The listing was taken down` | Follow Google's notice in the dashboard |
| `GitHub identity`, `Google identity exchange` or `Service account access failed` | Compare steps 2, 3 and 5 with the repository and environment names |
| `Store status failed: 403` | Check step 4 and `CWS_PUBLISHER_ID` |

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
