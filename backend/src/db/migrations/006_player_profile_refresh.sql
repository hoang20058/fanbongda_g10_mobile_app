ALTER TABLE players ADD COLUMN profile_checked_at TIMESTAMPTZ;
ALTER TABLE fixtures ADD COLUMN last_detail_attempt_at TIMESTAMPTZ;
