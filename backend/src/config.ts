import dotenv from 'dotenv';

const processMode = process.env.DATA_MODE?.trim();
if (!processMode || processMode === 'pitchapi') {
  dotenv.config({ path: '.env.providers', quiet: true });
}
// Có thể đặt DATA_MODE trong shell hoặc .env.providers để chọn chế độ tường minh.
// Key PitchAPI tại đây ưu tiên luồng thật, kể cả trên máy còn DATA_MODE cũ trong .env.
const preferredMode = process.env.DATA_MODE?.trim() || (process.env.PITCHAPI_KEY?.trim() ? 'pitchapi' : undefined);
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

function int(name: string, def: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) ? n : def;
}

function str(name: string, def = ''): string {
  const raw = process.env[name];
  return raw === undefined ? def : raw.trim();
}

export type DataMode = 'replay' | 'api-football' | 'pitchapi';

export interface LeagueConfig {
  leagueId: number;
  season: number;
}

function parseLeagues(raw: string): LeagueConfig[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pair) => {
      const [id, season] = pair.split(':').map((x) => Number(x.trim()));
      return { leagueId: id, season };
    })
    .filter((l) => Number.isFinite(l.leagueId) && Number.isFinite(l.season));
}

export interface NewsFeed {
  name: string;
  url: string;
}

/** NEWS_FEEDS="Tên nguồn|https://…/rss.xml,Tên nguồn 2|https://…" */
function parseFeeds(raw: string): NewsFeed[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name, url] = entry.includes('|') ? entry.split('|').map((x) => x.trim()) : [entry, entry];
      return { name: name || url, url };
    })
    .filter((f) => /^https?:\/\//i.test(f.url));
}

/** Nguồn tin mặc định khi dùng dữ liệu thật (RSS công khai của báo — chỉ lấy tiêu đề, tóm tắt và đường dẫn). */
const DEFAULT_NEWS_FEEDS = 'VnExpress Thể thao|https://vnexpress.net/rss/the-thao.rss,BBC Sport Football|https://feeds.bbci.co.uk/sport/football/rss.xml';

const requestedMode = preferredMode || str('DATA_MODE', 'pitchapi');
const mode: DataMode = requestedMode === 'replay' || requestedMode === 'api-football' ? requestedMode : 'pitchapi';

export const config = {
  port: int('PORT', 3000),
  jwtSecret: str('JWT_SECRET', 'dev-secret-change-me'),
  jwtExpiresIn: str('JWT_EXPIRES_IN', '30d'),
  databaseUrl: str('DATABASE_URL', 'postgres://fan:fan@localhost:5432/fanthethao'),
  redisUrl: str('REDIS_URL'),
  dataMode: mode as DataMode,
  replaySpeed: Math.max(1, int('REPLAY_SPEED', 9)),
  apiFootball: {
    key: str('APIFOOTBALL_KEY'),
    baseUrl: str('APIFOOTBALL_BASE_URL', 'https://v3.football.api-sports.io'),
    leagues: parseLeagues(str('APIFOOTBALL_LEAGUES', '340:2026')),
  },
  pitchApi: {
    key: str('PITCHAPI_KEY'),
  },
  soccerData: {
    key: str('SOCCER_DATA_KEY'),
  },
  pollLiveSeconds: Math.max(2, int('POLL_LIVE_SECONDS', mode === 'replay' ? 3 : 60)),
  pollScheduleSeconds: Math.max(10, int('POLL_SCHEDULE_SECONDS', mode === 'replay' ? 30 : 1800)),
  llm: {
    baseUrl: str('LLM_BASE_URL', 'https://api.openai.com/v1'),
    apiKey: str('LLM_API_KEY'),
    model: str('LLM_MODEL', 'gpt-4o-mini'),
    timeoutMs: int('LLM_TIMEOUT_MS', 8000),
    maxCallsPerHour: int('LLM_MAX_CALLS_PER_HOUR', 30),
  },
  /** Notion mục 4: tổng hợp tin tức. Chế độ phát lại dùng bản tin mô phỏng sinh từ dữ liệu trận. */
  news: {
    // Bỏ trống = mặc định theo chế độ (dữ liệu thật: VnExpress + BBC Sport; phát lại: chỉ bản tin mô phỏng); "off" = tắt
    feeds: parseFeeds(
      str('NEWS_FEEDS') === '' ? (mode !== 'replay' ? DEFAULT_NEWS_FEEDS : '') : str('NEWS_FEEDS').toLowerCase() === 'off' ? '' : str('NEWS_FEEDS'),
    ),
    pollSeconds: Math.max(15, int('NEWS_POLL_SECONDS', mode === 'replay' ? 30 : 900)),
    timeoutMs: int('NEWS_TIMEOUT_MS', 10_000),
  },
  firebaseServiceAccount: str('FIREBASE_SERVICE_ACCOUNT'),
  admin: {
    email: str('ADMIN_EMAIL', 'admin@fanthethao.local'),
    password: str('ADMIN_PASSWORD', 'admin123'),
  },
  /** Bật trong test để worker không tự chạy theo lịch. */
  disableSchedulers: str('DISABLE_SCHEDULERS') === '1',
};

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'dev-secret-change-me') {
  throw new Error('JWT_SECRET phải được cấu hình khi chạy production');
}
