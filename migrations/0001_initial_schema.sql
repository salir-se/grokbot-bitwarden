-- 0001_initial_schema.sql
-- Initial Cloudflare D1 / SQLite schema for grokbot-bitwarden (ADR-013, 07-architecture.md §7.2).
-- Strictly additive & idempotent. Never stores plaintext user credentials (SEC-1, INV-3).

CREATE TABLE IF NOT EXISTS provider_connection (
  connection_id            TEXT PRIMARY KEY,              -- bwc_<ULID>
  user_id                  TEXT NOT NULL,
  provider                 TEXT NOT NULL DEFAULT 'bitwarden',
  label                    TEXT NOT NULL,
  state                    TEXT NOT NULL,                 -- pairing | awaiting_verification | connected | degraded | revoked | disconnected
  state_version            INTEGER NOT NULL DEFAULT 1,    -- optimistic concurrency fence (WA-REL-03)
  relay_url                TEXT NOT NULL,
  peer_fingerprint         TEXT NULL,
  allow_item_name_discovery INTEGER NOT NULL DEFAULT 0,   -- opt-in boolean for ADR-014 SearchBitwardenItems
  paused_until             TEXT NULL,                     -- ISO-8601 UTC (SEC-11 denial pause)
  disconnect_requested_at  TEXT NULL,                     -- non-null fences all new requests/fills
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL,
  last_used_at             TEXT NULL,
  UNIQUE (user_id, provider, label)
);

CREATE INDEX IF NOT EXISTS idx_provider_connection_user_state
  ON provider_connection (user_id, provider, state);

-- Separate child table for KMS-wrapped key material so Disconnect can hard-delete keys cleanly (ADR-003).
CREATE TABLE IF NOT EXISTS connection_key_material (
  connection_id            TEXT PRIMARY KEY REFERENCES provider_connection(connection_id) ON DELETE CASCADE,
  kms_key_id               TEXT NOT NULL,
  dek_enc                  BLOB NOT NULL,
  remote_identity_enc      BLOB NOT NULL,
  psk_enc                  BLOB NULL,                     -- erased (NULL) immediately after NNpsk2 handshake
  noise_state_enc          BLOB NULL,
  updated_at               TEXT NOT NULL
);

-- Metadata-only grant tracking; plaintext credentials live solely in Fill Executor SecretBytes RAM.
CREATE TABLE IF NOT EXISTS credential_grant (
  entry_id                 TEXT PRIMARY KEY,              -- bwg_<ULID>
  request_id               TEXT NOT NULL,                 -- bwr_<ULID>
  connection_id            TEXT NULL REFERENCES provider_connection(connection_id) ON DELETE SET NULL,
  user_id                  TEXT NOT NULL,
  conversation_id          TEXT NOT NULL,
  agent_id                 TEXT NOT NULL,
  browser_id               TEXT NOT NULL,
  revision                 INTEGER NOT NULL DEFAULT 1,
  submission_intent_at     TEXT NULL,
  submission_outcome       TEXT NULL,                     -- pending | acknowledged | not_submitted
  website_origin           TEXT NOT NULL,
  reason                   TEXT NOT NULL,
  query_kind               TEXT NOT NULL,                 -- domain | search | id | item_ref
  state                    TEXT NOT NULL,
  error_code               TEXT NULL,
  proto_request_id         TEXT NOT NULL,
  requested_at             TEXT NOT NULL,
  decided_at               TEXT NULL,
  expires_at               TEXT NULL,
  consumed_at              TEXT NULL,
  has_totp                 INTEGER NOT NULL DEFAULT 0,
  kind                     TEXT NOT NULL DEFAULT 'login'
);

CREATE INDEX IF NOT EXISTS idx_credential_grant_conversation
  ON credential_grant (conversation_id, requested_at);

CREATE INDEX IF NOT EXISTS idx_credential_grant_state_expires
  ON credential_grant (state, expires_at);

-- Transactional metadata-only notification outbox (FR-25).
CREATE TABLE IF NOT EXISTS credential_notification (
  event_id                 TEXT PRIMARY KEY,
  entry_id                 TEXT NOT NULL REFERENCES credential_grant(entry_id) ON DELETE CASCADE,
  revision                 INTEGER NOT NULL,
  delivered_at             TEXT NULL,
  UNIQUE (entry_id, revision)
);

-- Metadata-only 90-day audit log (FR-20, SEC-1: no secrets, usernames, or item titles).
CREATE TABLE IF NOT EXISTS credential_audit (
  event_id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  event_ref                TEXT NOT NULL UNIQUE,          -- bwa_<ULID>
  at                       TEXT NOT NULL,
  user_id                  TEXT NOT NULL,
  connection_id            TEXT NULL,
  entry_id                 TEXT NULL,
  request_id               TEXT NULL,
  agent_id                 TEXT NULL,
  conversation_id          TEXT NULL,
  tool_call_id             TEXT NULL,
  trace_id                 TEXT NULL,
  website_host             TEXT NULL,
  type                     TEXT NOT NULL,
  outcome                  TEXT NOT NULL,
  error_code               TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_credential_audit_user_at
  ON credential_audit (user_id, at DESC);

CREATE INDEX IF NOT EXISTS idx_credential_audit_at
  ON credential_audit (at);

-- Append-only revocation tombstone table preventing D1 Time Travel restore resurrection (WA-SEC-05).
CREATE TABLE IF NOT EXISTS revoked_connection_ids (
  connection_id            TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL,
  revoked_at               TEXT NOT NULL,
  reason                   TEXT NOT NULL
);
