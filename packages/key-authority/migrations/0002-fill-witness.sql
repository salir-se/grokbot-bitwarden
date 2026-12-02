-- Independent metadata-only pre-effect witness. Never restored with the application database.
CREATE TABLE fill_witness (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL UNIQUE,
  enrollment_ref TEXT NOT NULL REFERENCES enrollments(enrollment_ref),
  connection_id TEXT NOT NULL REFERENCES connections(connection_id),
  entry_id TEXT NOT NULL,
  intent_sha256 TEXT NOT NULL,
  prepared TEXT NOT NULL,
  receiver_signing_key TEXT NOT NULL,
  permit TEXT NOT NULL,
  receipt TEXT
);
CREATE INDEX fill_witness_entry ON fill_witness(connection_id, entry_id, sequence DESC);
PRAGMA user_version = 2;
