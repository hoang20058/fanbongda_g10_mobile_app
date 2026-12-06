CREATE TABLE sync_checkpoints (
  source TEXT PRIMARY KEY,
  last_successful_sync_at TIMESTAMPTZ NOT NULL
);
