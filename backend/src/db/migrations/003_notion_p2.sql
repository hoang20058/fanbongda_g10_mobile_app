-- =====================================================================
-- 003_notion_p2.sql — Các ý tưởng còn lại trong trang Notion "Mobile app" và phạm vi P2 của đặc tả
--   * Notion mục 4  : tổng hợp tin tức từ nguồn tin (RSS) — tin mô phỏng khi chạy chế độ phát lại
--   * Notion mục 5  : đăng ký nhận thông báo tin tức về đội yêu thích
--   * Notion mục 6  : đánh giá trận đấu của người hâm mộ (số sao + nhận xét ngắn)
--   * FR19/FR20 (P2): sơ đồ cú sút, heatmap, live tracker theo sự kiện — chỉ khi nguồn có tọa độ
-- =====================================================================

-- ---------- Tin tức ----------
CREATE TABLE news_articles (
  id           BIGSERIAL PRIMARY KEY,
  provider     TEXT NOT NULL,                 -- 'rss' | 'replay'
  guid         TEXT NOT NULL,                 -- mã bài của nguồn, dùng để chống trùng
  source_name  TEXT NOT NULL,
  url          TEXT,                          -- NULL với tin mô phỏng (đọc ngay trong ứng dụng)
  title        TEXT NOT NULL,
  summary      TEXT,                          -- đoạn tóm tắt ngắn do nguồn cung cấp (không chép toàn bài)
  image_url    TEXT,
  published_at TIMESTAMPTZ NOT NULL,
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  fixture_id   BIGINT REFERENCES fixtures(id) ON DELETE CASCADE,  -- tin mô phỏng sinh từ một trận
  UNIQUE (provider, guid)
);
CREATE INDEX idx_news_published ON news_articles (published_at DESC, id DESC);

-- Gắn bài viết với đội được nhắc tới (để lọc theo đội và gửi thông báo cho người theo dõi đội)
CREATE TABLE news_article_teams (
  article_id BIGINT NOT NULL REFERENCES news_articles(id) ON DELETE CASCADE,
  team_id    BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, team_id)
);
CREATE INDEX idx_news_team ON news_article_teams (team_id);

-- Mặc định TẮT: chỉ người dùng chủ động đăng ký mới nhận thông báo tin tức
ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS news BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS article_id BIGINT REFERENCES news_articles(id) ON DELETE CASCADE;

-- ---------- Đánh giá trận của người hâm mộ ----------
CREATE TABLE match_reviews (
  id            BIGSERIAL PRIMARY KEY,
  fixture_id    BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating        SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment       TEXT,
  status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  hidden_reason TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fixture_id, user_id)                -- mỗi người một đánh giá cho mỗi trận, được sửa
);
CREATE INDEX idx_reviews_fixture ON match_reviews (fixture_id, id DESC);

CREATE TABLE review_reports (
  id          BIGSERIAL PRIMARY KEY,
  review_id   BIGINT NOT NULL REFERENCES match_reviews(id) ON DELETE CASCADE,
  reporter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL CHECK (reason IN ('spam', 'offensive', 'other')),
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (review_id, reporter_id)
);

-- ---------- P2: dữ liệu tọa độ (FR19, FR20) ----------
-- coords_source: NULL = nguồn không cung cấp tọa độ cho trận này; khác NULL = nhãn nguồn (dữ liệu mẫu phải ghi rõ)
ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS coords_source TEXT;

-- Tọa độ chuẩn hóa 0–100: x tính từ khung thành đội sút (0) tới khung thành đối phương (100), y theo chiều ngang sân
CREATE TABLE match_shots (
  fixture_id   BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  seq          INT NOT NULL,
  team_id      BIGINT NOT NULL REFERENCES teams(id),
  player_name  TEXT,
  player_key   TEXT,
  minute       INT NOT NULL,
  extra_minute INT,
  x            NUMERIC NOT NULL CHECK (x BETWEEN 0 AND 100),
  y            NUMERIC NOT NULL CHECK (y BETWEEN 0 AND 100),
  outcome      TEXT NOT NULL CHECK (outcome IN ('goal', 'saved', 'blocked', 'off_target')),
  situation    TEXT NOT NULL DEFAULT 'open_play' CHECK (situation IN ('open_play', 'penalty', 'set_piece')),
  PRIMARY KEY (fixture_id, seq)
);

-- Heatmap theo cầu thủ: lưới đếm số lần chạm bóng (cols × rows), hướng tấn công từ trái sang phải
CREATE TABLE player_heatmaps (
  fixture_id  BIGINT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  team_id     BIGINT NOT NULL REFERENCES teams(id),
  player_key  TEXT NOT NULL,
  player_name TEXT NOT NULL,
  cols        INT NOT NULL,
  rows        INT NOT NULL,
  cells       JSONB NOT NULL,                 -- mảng rows × cols số nguyên
  touches     INT NOT NULL,
  PRIMARY KEY (fixture_id, team_id, player_key)
);
