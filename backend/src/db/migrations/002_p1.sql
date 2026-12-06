-- =====================================================================
-- 002_p1.sql — Bảng cho phạm vi P1 (mục 9: "Các mục P1 chỉ cần tạo bảng khi đưa vào phạm vi")
-- =====================================================================

-- FR02 (P1): theo dõi cầu thủ
ALTER TABLE follows DROP CONSTRAINT IF EXISTS follows_target_type_check;
ALTER TABLE follows ADD CONSTRAINT follows_target_type_check CHECK (target_type IN ('team', 'competition', 'player'));

-- FR05 (P1): tìm cầu thủ
ALTER TABLE players ADD COLUMN IF NOT EXISTS search_name TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_players_search ON players (search_name);

-- Mốc thời gian phục vụ khóa dự đoán (FR16), cửa sổ bình chọn (FR17) và chấm điểm theo phiên bản kết quả (BR05)
ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;   -- lần đầu ghi nhận trận đã bắt đầu
ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;  -- lần đầu ghi nhận trận kết thúc
ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS result_version INT NOT NULL DEFAULT 0;
ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS result_key TEXT;          -- kết quả đã chấm, ví dụ "2-1" hoặc "void"

-- FR09: thống kê cầu thủ theo trận; rating chỉ lưu khi nhà cung cấp có (không tự tạo điểm)
CREATE TABLE player_match_stats (
  fixture_id    BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  team_id       BIGINT NOT NULL REFERENCES teams(id),
  player_key    TEXT NOT NULL,                -- mã nhà cung cấp, hoặc "n:<tên bỏ dấu>"
  player_id     BIGINT REFERENCES players(id) ON DELETE SET NULL,
  player_name   TEXT NOT NULL,
  number        INT,
  position      TEXT,
  substitute    BOOLEAN,
  minutes       INT,
  rating        NUMERIC,                      -- NULL = nguồn không chấm điểm (không phải 0)
  rating_source TEXT,
  goals         INT,
  assists       INT,
  shots_total   INT,
  shots_on      INT,
  passes_total  INT,
  passes_key    INT,
  tackles       INT,
  saves         INT,
  yellow_cards  INT,
  red_cards     INT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, team_id, player_key)
);
CREATE INDEX idx_pms_player ON player_match_stats (player_id);

-- FR13: dự đoán do nguồn cung cấp (lưu đệm để tiết kiệm hạn mức)
CREATE TABLE source_predictions (
  fixture_id BIGINT PRIMARY KEY REFERENCES fixtures(id) ON DELETE CASCADE,
  provider   TEXT NOT NULL,
  available  BOOLEAN NOT NULL,
  payload    JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- FR12: nhật ký hỏi đáp thống kê (giới hạn tần suất, đối chiếu khi nghiệm thu)
CREATE TABLE stat_questions (
  id           BIGSERIAL PRIMARY KEY,
  fixture_id   BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  user_id      BIGINT REFERENCES users(id) ON DELETE SET NULL,
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('rules', 'ai', 'none')),
  data_version INT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Cộng đồng (FR15) ----------
CREATE TABLE chat_messages (
  id            BIGSERIAL PRIMARY KEY,
  fixture_id    BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  hidden_reason TEXT,
  hidden_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chat_fixture ON chat_messages (fixture_id, id DESC);
CREATE INDEX idx_chat_user_time ON chat_messages (user_id, created_at DESC);

CREATE TABLE message_reports (
  id          BIGSERIAL PRIMARY KEY,
  message_id  BIGINT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  reporter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL CHECK (reason IN ('spam', 'offensive', 'other')),
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_id)
);

-- Reaction được gộp theo khung thời gian ngắn thay vì lưu từng lượt
CREATE TABLE reaction_aggregates (
  fixture_id   BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  bucket_start TIMESTAMPTZ NOT NULL,
  emoji        TEXT NOT NULL,
  count        INT NOT NULL,
  PRIMARY KEY (fixture_id, bucket_start, emoji)
);

-- ---------- Dự đoán, bình chọn, điểm, huy hiệu (FR16, FR17, BR05) ----------
CREATE TABLE predictions (
  id                    BIGSERIAL PRIMARY KEY,
  fixture_id            BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  user_id               BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  home_goals            INT NOT NULL CHECK (home_goals BETWEEN 0 AND 20),
  away_goals            INT NOT NULL CHECK (away_goals BETWEEN 0 AND 20),
  points                INT,                  -- điểm theo phiên bản kết quả gần nhất
  scored_result_version INT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fixture_id, user_id)                -- mỗi người một dự đoán cho mỗi trận
);

-- Sổ điểm có phiên bản kết quả: chấm lại khi sửa kết quả chỉ ghi thêm phần chênh lệch, đúng một lần mỗi phiên bản
CREATE TABLE point_ledger (
  id             BIGSERIAL PRIMARY KEY,
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prediction_id  BIGINT NOT NULL REFERENCES predictions(id) ON DELETE CASCADE,
  fixture_id     BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  result_version INT NOT NULL,
  result_key     TEXT NOT NULL,
  points         INT NOT NULL,
  delta          INT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (prediction_id, result_version)
);
CREATE INDEX idx_ledger_user ON point_ledger (user_id);

CREATE TABLE player_votes (
  fixture_id  BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id     BIGINT NOT NULL REFERENCES teams(id),
  player_key  TEXT NOT NULL,
  player_name TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, user_id)           -- mỗi người một phiếu, được đổi trước khi khóa
);

CREATE TABLE badges (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, code)
);
