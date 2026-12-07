# Extension Receiver, Key Bootstrap & Emergency-Stop Recovery

**Applies to:** `browser-receiver` (MV3 Extension Credential Receiver), `fill-executor` (opaque Fill Controller & Browser Host), `key-authority` (`gbb-authority`), `ap-relay`
**Related runbooks:** [RB-DESYNC-01](./RB-DESYNC-01.md) · [RB-KILL-01](./RB-KILL-01.md) · [RB-KMS-01](./RB-KMS-01.md) · [RB-CANARY-01](./RB-CANARY-01.md)

---

## 1. Purpose and Governing Boundaries

Under the [Extension Autofill Profile](../spec/13-extension-autofill-profile.md), the restricted Chromium MV3 Extension Credential Receiver owns `Noise_NNpsk2` transport decryption, approved-item transient memory, and form input/cleanup, while the host Fill Controller (`packages/fill-executor`) exchanges only opaque grants, operations, and bounded receipts. An independent `key-authority` (`packages/key-authority`) seals receiver bootstrap keys and records pre-effect witnesses.

Because browser extensions suspend, host processes restart, and private channels can fail mid-operation, every failure mode below is designed to **fail closed**—preserving quarantine and revocation fences rather than falling back to host plaintext password typing or an unverified unlocked vault extension ([ADR-0016](../adr/0016-extension-backed-approved-item-autofill.md), [ADR-0020](../adr/0020-independent-receiver-enrollment-and-live-leases.md)).

---

## 2. Receiver Unavailable or Capability / Version Mismatch

### Symptoms
- Operations fail before credential release with `FEATURE_UNAVAILABLE` (`packages/common/src/errors.ts`).
- `browser-host` cannot establish the private worker channel or detects a mismatched receiver version/capability profile.

### Recovery Procedure
1. **Verify pinned build & capability profile:**
   - Confirm the installed unpacked/ZIP extension receiver (`browser-receiver`) matches the reviewed build manifest (`manifest.json` / `build-receipt.json`) and Chromium version (`159.0.8154.6` in CI/qualified runtime).
   - Never fall back automatically to raw-CDP host password typing (`F1`) or a stock full-vault extension.
2. **Check Browser Host (`gbb-controller`) isolation & private channel:**
   - Confirm the private CDP/extension channel is healthy and unreachable from the agent network/filesystem namespace (`ADR-0008`, `SEC-3`).
3. **Restore receiver availability:**
   - Reload or relaunch the managed Chromium profile with the verified receiver artifact, then re-run capability negotiation before allowing new `RequestBitwardenLogins` calls.

---

## 3. Artifact and Channel Integrity Failures

### Symptoms
- Enrollment or operation permit verification fails during channel handshake or `key-authority` signature verification.
- Suspect extension substitution, tampered manifest, or forged controller/browser epoch.

### Governance Rule
An extension manifest name or Chrome extension ID alone is **never** cryptographic attestation (`13-extension-autofill-profile.md`, `NV-02`). Channel integrity requires verified artifact digests, independent `key-authority` recipient-sealed bootstrap envelopes, and authenticated session/epoch binding.

### Recovery Procedure
1. **Fence immediately:** Keep `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` or revoke the impacted connection (`RB-KILL-01`).
2. **Quarantine the browser profile:** Terminate the managed Chromium session so any tampered extension worker cannot execute.
3. **Verify binary & ZIP checksums:** Download the files for your architecture (for example `gbb-<version>-linux-x64.zip` and `gbb-browser-receiver-<version>.zip`) together with `SHA256SUMS` into one folder, then run `sha256sum --check --ignore-missing SHA256SUMS` there. Every file name in the checksum list is a release file name. Unzip the Linux archive to get `gbb-controller` and `gbb-authority`.
4. **Re-provision clean artifacts** and require fresh owner pairing before re-enabling.

---

## 4. Key-Bootstrap Failures

### Symptoms
- Pairing or receiver startup fails with `PAIRING_FAILED`, HPKE unwrap failure, or stale epoch/lease rejection.

### Recovery Procedure
1. **Check key-authority health and KMS binding:**
   - Verify `gbb-authority` is running, migrations are current, and external KMS unwrap succeeds in staging/production ([RB-KMS-01](./RB-KMS-01.md)).
   - Confirm `APP_ENV=production` is not attempting to use `LocalDevKms`.
2. **Verify pairing PSK ingress & lease state:**
   - Confirm the pairing token was submitted exclusively through the write-only secure ingress (never via chat, MCP arguments, or URLs—if leaked, burn immediately via [RB-CANARY-01](./RB-CANARY-01.md)).
   - Because bootstrap uses recipient-sealed envelopes (`ADR-0020`), failed pairing deletes the unverified key child row while retaining the owner-bound metadata row for retry with fresh keys and pairing generation (`06-tool-contracts.md`).
3. **Re-enroll receiver:**
   - Restart the receiver bootstrap enrollment (`enrollReceiver`) so `key-authority` issues a new epoch and fresh short-lived live lease.

---

## 5. Extension Suspension, Restart & Cleanup Quarantine Recovery

### Symptoms
- MV3 service worker suspended mid-fill or host Fill Controller restarted (`FR-26`, `T-EXP-04`).
- `SUBMISSION_UNKNOWN` (`SEC-19`) or `disconnect_cleanup_missed` (`FR-13`) reported.

### Recovery Procedure
1. **MV3 suspension/restart before input:**
   - Old transport epoch and pending protocol request IDs are fenced automatically (`FR-26`); no credential payload is reconstructed from disk.
   - Notify originating conversation via durable notification outbox (`FR-25`); user initiates a fresh request if still needed.
2. **Possible input or uncertain submission (`SUBMISSION_UNKNOWN`):**
   - **Never retry submission automatically.** The grant is consumed (`SEC-19`).
   - Keep Broker observation exclusion and browser target quarantine active until cleanup verification succeeds or the target browser tab/context is discarded (`SEC-8`, `T-SEC-10`, `T-SEC-15`).
3. **Remote revocation when receiver is unreachable (`T-REV-05`):**
   - Commit `revoked` state in `PresenceBindingDurableObject`, `key-authority`, and D1 first (`FR-13`).
   - Retain the fence and quarantine the unreachable browser context until cleanup completes or the browser instance is destroyed.

---

## 6. Emergency-Stop Procedure

If any active security, key-integrity, or canary incident occurs:

1. **Disable native dispatch immediately:** Set `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` (returns `FEATURE_DISABLED`, see [RB-KILL-01](./RB-KILL-01.md)).
2. **Revoke active connections on `ap-relay`:** Issue signed `POST /control/presence` (`action: "revoke"`) and clear `PRESENCE_CONTROLLERS` if controller compromise is suspected.
3. **Quarantine managed browser instances:** Terminate active managed Chromium contexts to wipe transient receiver memory.
4. **Audit and recover:** Follow [RB-CANARY-01](./RB-CANARY-01.md) or [RB-KMS-01](./RB-KMS-01.md) before lifting the emergency stop.
