CREATE TABLE discovery_policy (
  connection_id TEXT PRIMARY KEY REFERENCES connections(connection_id),
  user_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  profile TEXT NOT NULL,
  peer_fingerprint TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0)
);
CREATE TABLE discovery_attempt (
  operation_id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(connection_id),
  user_id TEXT NOT NULL,
  receiver_epoch TEXT NOT NULL,
  generation INTEGER NOT NULL,
  policy_revision INTEGER NOT NULL,
  scope_digest TEXT NOT NULL,
  operation_expires_at INTEGER NOT NULL,
  reserved_at INTEGER NOT NULL
);
CREATE INDEX discovery_attempt_window ON discovery_attempt(connection_id,reserved_at);
INSERT INTO metadata(name,value) VALUES ('discovery-clock-fenced',X'30');
PRAGMA user_version = 3;
