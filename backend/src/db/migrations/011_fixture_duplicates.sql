-- Preserve historical URLs, user activity and the original provider payload.
ALTER TABLE fixtures ADD COLUMN canonical_fixture_id BIGINT REFERENCES fixtures(id);
ALTER TABLE fixtures ADD CHECK (canonical_fixture_id IS NULL OR canonical_fixture_id <> id);
CREATE VIEW current_fixtures AS SELECT * FROM fixtures WHERE canonical_fixture_id IS NULL;
