CREATE TABLE bsd_team_links (
  source_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL UNIQUE
);

CREATE TABLE bsd_player_links (
  source_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL UNIQUE
);

CREATE TABLE bsd_season_leaders (
  season_id BIGINT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('goals', 'assists')),
  rank INTEGER NOT NULL,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team_id BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  value INTEGER NOT NULL,
  matches INTEGER NOT NULL,
  PRIMARY KEY (season_id, category, rank)
);
