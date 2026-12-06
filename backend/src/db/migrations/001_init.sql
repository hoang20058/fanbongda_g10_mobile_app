-- =====================================================================
-- 001_init.sql — Mô hình dữ liệu P0 (mục 9 của đặc tả)
-- Thời điểm luôn lưu bằng timestamptz (UTC) — FR04
-- =====================================================================

-- ---------- Tài khoản ----------
CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,                 -- bcrypt, không lưu văn bản thuần (FR01)
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  onboarded     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE device_tokens (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token        TEXT NOT NULL UNIQUE,
  platform     TEXT NOT NULL DEFAULT 'android',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_device_tokens_user ON device_tokens(user_id);

-- Ràng buộc duy nhất theo người và đối tượng (mục 9)
CREATE TABLE follows (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('team', 'competition')),
  target_id   BIGINT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_type, target_id)
);
CREATE INDEX idx_follows_target ON follows(target_type, target_id);

CREATE TABLE notification_preferences (
  user_id           BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  pre_match         BOOLEAN NOT NULL DEFAULT TRUE,
  pre_match_minutes INT NOT NULL DEFAULT 15 CHECK (pre_match_minutes IN (15, 30, 60)),
  kickoff           BOOLEAN NOT NULL DEFAULT TRUE,
  goal              BOOLEAN NOT NULL DEFAULT TRUE,
  red_card          BOOLEAN NOT NULL DEFAULT TRUE,
  full_time         BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Bóng đá ----------
CREATE TABLE competitions (
  id            BIGSERIAL PRIMARY KEY,
  provider      TEXT NOT NULL,
  provider_id   TEXT NOT NULL,
  name          TEXT NOT NULL,
  search_name   TEXT NOT NULL DEFAULT '',     -- tên bỏ dấu để tìm kiếm (FR05)
  country       TEXT,
  type          TEXT NOT NULL DEFAULT 'league' CHECK (type IN ('league', 'cup')),
  logo_url      TEXT,
  supported     BOOLEAN NOT NULL DEFAULT TRUE,  -- quản trị viên bật/tắt giải hỗ trợ
  has_standings BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (provider, provider_id)
);

CREATE TABLE seasons (
  id             BIGSERIAL PRIMARY KEY,
  competition_id BIGINT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  year           INT NOT NULL,
  label          TEXT NOT NULL,
  start_date     DATE,
  end_date       DATE,
  is_current     BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (competition_id, year)
);

CREATE TABLE teams (
  id          BIGSERIAL PRIMARY KEY,
  provider    TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  search_name TEXT NOT NULL DEFAULT '',
  short_name  TEXT,
  country     TEXT,
  founded     INT,
  venue_name  TEXT,
  venue_city  TEXT,
  logo_url    TEXT,
  UNIQUE (provider, provider_id)
);
CREATE INDEX idx_teams_search ON teams (search_name);

CREATE TABLE season_teams (
  season_id BIGINT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  team_id   BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (season_id, team_id)
);

-- Danh sách cầu thủ của đội (hiển thị theo dữ liệu khả dụng — FR08)
CREATE TABLE players (
  id          BIGSERIAL PRIMARY KEY,
  provider    TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  team_id     BIGINT REFERENCES teams(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  position    TEXT,
  number      INT,
  nationality TEXT,
  age         INT,
  UNIQUE (provider, provider_id)
);
CREATE INDEX idx_players_team ON players(team_id);

CREATE TABLE fixtures (
  id                BIGSERIAL PRIMARY KEY,
  provider          TEXT NOT NULL,
  provider_id       TEXT NOT NULL,
  competition_id    BIGINT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  season_id         BIGINT REFERENCES seasons(id) ON DELETE SET NULL,
  round             TEXT,
  kickoff_at        TIMESTAMPTZ NOT NULL,
  status_code       TEXT NOT NULL,          -- mã gốc: NS, 1H, HT, 2H, ET, P, FT, AET, PEN, PST, CANC, ABD...
  status_group      TEXT NOT NULL CHECK (status_group IN ('scheduled', 'live', 'finished', 'postponed', 'cancelled')),
  elapsed           INT,
  elapsed_extra     INT,
  home_team_id      BIGINT NOT NULL REFERENCES teams(id),
  away_team_id      BIGINT NOT NULL REFERENCES teams(id),
  home_goals        INT,
  away_goals        INT,
  ht_home           INT,
  ht_away           INT,
  ft_home           INT,                    -- tỉ số sau 90' + bù giờ (dùng cho chấm dự đoán ở P1)
  ft_away           INT,
  venue_name        TEXT,
  venue_city        TEXT,
  referee           TEXT,
  data_version      INT NOT NULL DEFAULT 0, -- tăng mỗi khi snapshot thay đổi (BR03/BR04)
  snapshot_hash     TEXT,
  has_detail        BOOLEAN NOT NULL DEFAULT FALSE,
  stats_available   BOOLEAN NOT NULL DEFAULT FALSE,
  lineups_available BOOLEAN NOT NULL DEFAULT FALSE,
  synced_at         TIMESTAMPTZ,            -- lần đồng bộ thành công gần nhất
  changed_at        TIMESTAMPTZ,            -- lần dữ liệu thay đổi gần nhất
  UNIQUE (provider, provider_id)
);
CREATE INDEX idx_fixtures_kickoff ON fixtures(kickoff_at);
CREATE INDEX idx_fixtures_status ON fixtures(status_group);
CREATE INDEX idx_fixtures_home ON fixtures(home_team_id, kickoff_at);
CREATE INDEX idx_fixtures_away ON fixtures(away_team_id, kickoff_at);
CREATE INDEX idx_fixtures_comp ON fixtures(competition_id, kickoff_at);

-- ---------- Diễn biến ----------
CREATE TABLE match_events (
  id                 BIGSERIAL PRIMARY KEY,
  fixture_id         BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  event_key          TEXT NOT NULL,         -- mã nguồn hoặc dấu vân tay bản ghi (BR04)
  type               TEXT NOT NULL,         -- GOAL | CARD | SUBST | VAR
  detail             TEXT NOT NULL,         -- mã chuẩn hóa, ví dụ NORMAL_GOAL, YELLOW, VAR_GOAL_CANCELLED
  detail_raw         TEXT,                  -- nhãn gốc của nguồn
  comment            TEXT,                  -- ghi chú gốc của nguồn (nếu có)
  minute             INT NOT NULL,
  extra_minute       INT,
  team_id            BIGINT REFERENCES teams(id),
  player_name        TEXT,
  assist_name        TEXT,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  first_seen_version INT NOT NULL,
  last_seen_version  INT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fixture_id, event_key)
);
CREATE INDEX idx_events_fixture ON match_events(fixture_id, minute);

CREATE TABLE match_snapshots (
  id         BIGSERIAL PRIMARY KEY,
  fixture_id BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  version    INT NOT NULL,
  hash       TEXT NOT NULL,
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fixture_id, version)
);

-- Thống kê theo trận; value NULL = "Chưa có dữ liệu" (khác với số 0 — BR02)
CREATE TABLE team_match_stats (
  fixture_id BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  team_id    BIGINT NOT NULL REFERENCES teams(id),
  stat_key   TEXT NOT NULL,
  value      NUMERIC,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, team_id, stat_key)
);

CREATE TABLE fixture_lineups (
  fixture_id  BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  team_id     BIGINT NOT NULL REFERENCES teams(id),
  formation   TEXT,
  coach       TEXT,
  start_xi    JSONB NOT NULL DEFAULT '[]',
  substitutes JSONB NOT NULL DEFAULT '[]',
  PRIMARY KEY (fixture_id, team_id)
);

CREATE TABLE standings (
  season_id     BIGINT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  team_id       BIGINT NOT NULL REFERENCES teams(id),
  group_name    TEXT NOT NULL DEFAULT '',
  rank          INT NOT NULL,
  points        INT NOT NULL,
  played        INT NOT NULL,
  win           INT NOT NULL,
  draw          INT NOT NULL,
  lose          INT NOT NULL,
  goals_for     INT NOT NULL,
  goals_against INT NOT NULL,
  form          TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (season_id, team_id, group_name)
);

-- ---------- Phân tích ----------
CREATE TABLE analyses (
  id           BIGSERIAL PRIMARY KEY,
  fixture_id   BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,              -- halftime | fulltime | checkpoint
  checkpoint   INT NOT NULL DEFAULT 0,     -- phút của mốc (với kind = checkpoint)
  data_version INT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('template', 'ai')),
  status       TEXT NOT NULL CHECK (status IN ('ready', 'failed')),
  content      TEXT,
  model        TEXT,
  error        TEXT,
  input        JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fixture_id, kind, checkpoint, data_version, source)
);
CREATE INDEX idx_analyses_fixture ON analyses(fixture_id, created_at DESC);

-- ---------- Thông báo ----------
CREATE TABLE notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fixture_id BIGINT REFERENCES fixtures(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,                 -- pre_match | kickoff | goal | goal_cancelled | red_card | full_time
  dedupe_key TEXT NOT NULL UNIQUE,          -- chống gửi lặp (BR04, BR07)
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

-- Outbox: công việc cần thử lại (gửi push) — mục 8
CREATE TABLE outbox_jobs (
  id              BIGSERIAL PRIMARY KEY,
  kind            TEXT NOT NULL,
  notification_id BIGINT REFERENCES notifications(id) ON DELETE CASCADE,
  payload         JSONB NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'cancelled')),
  attempts        INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_outbox_pending ON outbox_jobs(status, next_attempt_at);

-- ---------- Theo dõi hạn mức API (NFR06) ----------
CREATE TABLE api_call_log (
  id              BIGSERIAL PRIMARY KEY,
  provider        TEXT NOT NULL,
  endpoint        TEXT NOT NULL,
  ok              BOOLEAN NOT NULL,
  status_code     INT,
  quota_remaining INT,
  duration_ms     INT,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_api_call_log_time ON api_call_log(created_at DESC);
