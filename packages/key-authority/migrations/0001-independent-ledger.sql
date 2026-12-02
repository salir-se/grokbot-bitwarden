PRAGMA foreign_keys = ON;
CREATE TABLE metadata (name TEXT PRIMARY KEY, value BLOB NOT NULL);
CREATE TABLE connections (
  connection_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, pairing_ref TEXT NOT NULL UNIQUE,
  relay_url TEXT NOT NULL, peer_fingerprint TEXT NOT NULL, status TEXT NOT NULL,
  generation INTEGER NOT NULL, lease_seq INTEGER NOT NULL DEFAULT 0,
  state_seq INTEGER NOT NULL DEFAULT 0, last_issued INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0, current_ref TEXT,
  psk BLOB, identity BLOB, noise BLOB
);
CREATE TABLE enrollments (
  enrollment_ref TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES connections(connection_id),
  generation INTEGER NOT NULL, controller_id TEXT NOT NULL, artifact_sha256 TEXT NOT NULL,
  offer TEXT NOT NULL, nonce TEXT NOT NULL UNIQUE, capsule TEXT, ack TEXT, state_digest TEXT,
  terminal INTEGER NOT NULL DEFAULT 0, revoked_generation INTEGER, cleanup_cipher BLOB
);
PRAGMA user_version = 1;
