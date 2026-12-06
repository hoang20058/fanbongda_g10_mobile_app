CREATE TABLE fixture_provider_links (
  fixture_id BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  source_fixture_id TEXT NOT NULL,
  source_home_id TEXT NOT NULL,
  source_away_id TEXT NOT NULL,
  PRIMARY KEY (fixture_id, source),
  UNIQUE (source, source_fixture_id)
);

ALTER TABLE players ADD COLUMN photo_url TEXT;
