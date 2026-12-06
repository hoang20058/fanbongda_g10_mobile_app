CREATE INDEX IF NOT EXISTS idx_pms_player_key_appearances
  ON player_match_stats (player_key, fixture_id) WHERE minutes > 0;
