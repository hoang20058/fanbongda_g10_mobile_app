import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { HttpError, log } from '../util/log.js';
import { foldVi } from '../util/text.js';
import { replayNewsItems } from './replayNews.js';
import { FeedItem, parseFeed } from './rss.js';

/**
 * Notion mục 4 — tổng hợp tin tức; mục 5 — đăng ký nhận thông báo tin tức về đội yêu thích.
 *  - Dữ liệu thật: đọc RSS công khai của các báo cấu hình trong NEWS_FEEDS (tiêu đề, tóm tắt ngắn, đường dẫn bài gốc).
 *  - Chế độ phát lại: bản tin mô phỏng dựng từ dữ liệu trận đã lưu, gắn nhãn rõ ràng.
 *  - Bài viết được gắn với đội được nhắc tên để lọc theo đội và gửi thông báo cho người theo dõi đội đó.
 *  - Thông báo tin tức mặc định TẮT; chỉ gửi cho bài mới xuất hiện sau lần đồng bộ đầu tiên của mỗi nguồn
 *    (khởi động lại không gửi dồn hàng loạt bài cũ) và chống gửi lặp theo mã bài (BR07).
 */

export type NewsProvider = 'rss' | 'replay';
export const REPLAY_SOURCE_NAME = 'Bản tin mô phỏng';

interface Candidate extends FeedItem {
  teamIds: number[];
  fixtureId?: number | null;
}

/** Nguồn đã đồng bộ thành công ít nhất một lần trong tiến trình này. */
const primed = new Set<string>();
export const newsStatus = {
  lastSyncAt: null as Date | null,
  feeds: {} as Record<string, { ok: boolean; at: string; items: number; error?: string }>,
};

export function resetNewsState() {
  primed.clear();
  newsStatus.lastSyncAt = null;
  newsStatus.feeds = {};
}

export type FeedFetcher = (url: string) => Promise<string>;

async function httpFetch(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.news.timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'user-agent': 'FanBongDa-BTL/1.0 (RSS reader)',
        accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 3_000_000) throw new Error('Nguồn tin trả về dữ liệu quá lớn');
    return new TextDecoder('utf-8').decode(buf);
  } finally {
    clearTimeout(timer);
  }
}

let fetcher: FeedFetcher = httpFetch;
/** Dùng trong kiểm thử để không gọi mạng thật. */
export function setFeedFetcher(f: FeedFetcher | null) {
  fetcher = f ?? httpFetch;
}

// ------------------------------------------------------------------ gắn bài viết với đội
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface TeamMatcher {
  id: number;
  patterns: RegExp[];
}

export async function teamMatchers(provider: string): Promise<TeamMatcher[]> {
  const rows = await query<{ id: number; name: string; short_name: string | null }>('SELECT id, name, short_name FROM teams WHERE provider = $1', [provider]);
  return rows.map((t) => {
    const names = new Set<string>();
    const full = foldVi(t.name);
    if (full.length >= 3) names.add(full);
    // "Manchester United FC" → "manchester united": bỏ tiền tố/hậu tố câu lạc bộ phổ biến
    const core = full.replace(/\b(fc|cf|afc|sc|clb|club)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (core.length >= 5 && core !== full) names.add(core);
    if (t.short_name) {
      const s = foldVi(t.short_name);
      if (s.length >= 4) names.add(s);
    }
    return { id: t.id, patterns: [...names].map((n) => new RegExp(`(^|[^a-z0-9])${escapeRe(n)}($|[^a-z0-9])`)) };
  });
}

export function matchTeams(matchers: TeamMatcher[], text: string): number[] {
  const hay = foldVi(text);
  return matchers.filter((m) => m.patterns.some((p) => p.test(hay))).map((m) => m.id);
}

// ------------------------------------------------------------------ đồng bộ
async function store(provider: NewsProvider, sourceKey: string, sourceName: string, items: Candidate[]): Promise<number> {
  const firstSync = !primed.has(sourceKey);
  let inserted = 0;
  for (const it of items) {
    const row = await queryOne<{ id: number; inserted: boolean }>(
      `INSERT INTO news_articles (provider, guid, source_name, url, title, summary, image_url, published_at, fixture_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (provider, guid) DO UPDATE SET
         title = EXCLUDED.title, summary = EXCLUDED.summary, source_name = EXCLUDED.source_name,
         image_url = COALESCE(EXCLUDED.image_url, news_articles.image_url), url = COALESCE(EXCLUDED.url, news_articles.url)
       RETURNING id, (xmax = 0) AS inserted`,
      [provider, it.guid, sourceName, it.url, it.title, it.summary, it.imageUrl, it.publishedAt, it.fixtureId ?? null],
    );
    if (!row) continue;
    if (it.teamIds.length) {
      await query(
        `INSERT INTO news_article_teams (article_id, team_id) SELECT $1, t FROM unnest($2::bigint[]) AS t
         WHERE EXISTS (SELECT 1 FROM teams WHERE id = t) ON CONFLICT DO NOTHING`,
        [row.id, it.teamIds],
      );
    }
    if (!row.inserted) continue;
    inserted++;
    // Chỉ báo bài thật sự mới: không phải lần đồng bộ đầu của nguồn và bài đăng trong 6 giờ gần đây
    if (!firstSync && it.teamIds.length && it.publishedAt.getTime() > Date.now() - 6 * 3600_000) {
      await notifyNewsFollowers(row.id, provider, it.guid, it.title, it.teamIds);
    }
  }
  primed.add(sourceKey);
  return inserted;
}

export async function syncNews(): Promise<number> {
  let total = 0;
  if (config.dataMode === 'replay') {
    const items = await replayNewsItems();
    total += await store('replay', 'replay', REPLAY_SOURCE_NAME, items);
    newsStatus.feeds[REPLAY_SOURCE_NAME] = { ok: true, at: new Date().toISOString(), items: items.length };
  }
  if (config.news.feeds.length) {
    const matchers = await teamMatchers(config.dataMode === 'replay' ? 'replay' : 'pitchapi');
    for (const feed of config.news.feeds) {
      try {
        const xml = await fetcher(feed.url);
        const items = parseFeed(xml).slice(0, 60);
        const candidates: Candidate[] = items.map((it) => ({ ...it, teamIds: matchTeams(matchers, `${it.title} ${it.summary ?? ''}`) }));
        total += await store('rss', `rss:${feed.url}`, feed.name, candidates);
        newsStatus.feeds[feed.name] = { ok: true, at: new Date().toISOString(), items: items.length };
      } catch (e) {
        newsStatus.feeds[feed.name] = { ok: false, at: new Date().toISOString(), items: 0, error: (e as Error).message };
        log.warn('news', `Không đọc được nguồn tin ${feed.name}: ${(e as Error).message}`);
      }
    }
    // Chỉ giữ tin trong 30 ngày
    await query(`DELETE FROM news_articles WHERE provider = 'rss' AND published_at < now() - interval '30 days'`);
  }
  newsStatus.lastSyncAt = new Date();
  return total;
}

/** Thông báo cho người theo dõi đội (hoặc cầu thủ của đội) đã BẬT nhận tin tức. */
export async function notifyNewsFollowers(articleId: number, provider: NewsProvider, guid: string, title: string, teamIds: number[]) {
  const names = await query<{ name: string }>('SELECT name FROM teams WHERE id = ANY($1::bigint[]) ORDER BY name', [teamIds]);
  const label = names.map((n) => n.name).join(' – ');
  return query(
    `WITH recipients AS (
       SELECT DISTINCT fl.user_id
       FROM follows fl
       LEFT JOIN notification_preferences p ON p.user_id = fl.user_id
       WHERE ((fl.target_type = 'team' AND fl.target_id = ANY($1::bigint[]))
           OR (fl.target_type = 'player' AND EXISTS (SELECT 1 FROM players pl WHERE pl.id = fl.target_id AND pl.team_id = ANY($1::bigint[]))))
         AND COALESCE(p.enabled, TRUE)
         AND COALESCE(p.news, FALSE)
     ), inserted AS (
       INSERT INTO notifications (user_id, article_id, type, dedupe_key, title, body)
       SELECT r.user_id, $2, 'news', r.user_id::text || ':news:' || $3, $4, $5 FROM recipients r
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id
     )
     INSERT INTO outbox_jobs (kind, notification_id) SELECT 'push', id FROM inserted RETURNING id`,
    [teamIds, articleId, `${provider}:${guid}`, `Tin mới về ${label}`, title],
  );
}

// ------------------------------------------------------------------ đọc
export function newsProvidersShown(): NewsProvider[] {
  return config.dataMode === 'replay' ? ['replay', 'rss'] : ['rss'];
}

export function newsConfigured() {
  return config.dataMode === 'replay' || config.news.feeds.length > 0;
}

export function newsSources(): string[] {
  return [...(config.dataMode === 'replay' ? [REPLAY_SOURCE_NAME] : []), ...config.news.feeds.map((f) => f.name)];
}

const ARTICLE_SELECT = `
  SELECT a.*, COALESCE((
    SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'shortName', t.short_name, 'logoUrl', t.logo_url) ORDER BY t.name)
    FROM news_article_teams nt JOIN teams t ON t.id = nt.team_id WHERE nt.article_id = a.id), '[]'::json) AS teams
  FROM news_articles a`;

export function articleDTO(a: any) {
  return {
    id: a.id,
    title: a.title,
    summary: a.summary,
    url: a.url,
    imageUrl: a.image_url,
    sourceName: a.source_name,
    simulated: a.provider === 'replay',
    publishedAt: new Date(a.published_at).toISOString(),
    fixtureId: a.fixture_id,
    teams: a.teams ?? [],
  };
}

export async function listNews(opts: { teamIds?: number[] | null; before?: number | null; limit: number }) {
  const params: unknown[] = [newsProvidersShown()];
  let where = 'a.provider = ANY($1::text[])';
  if (opts.teamIds) {
    params.push(opts.teamIds);
    where += ` AND EXISTS (SELECT 1 FROM news_article_teams nt WHERE nt.article_id = a.id AND nt.team_id = ANY($${params.length}::bigint[]))`;
  }
  if (opts.before) {
    params.push(opts.before);
    where += ` AND (a.published_at, a.id) < (SELECT published_at, id FROM news_articles WHERE id = $${params.length})`;
  }
  params.push(opts.limit + 1);
  const rows = await query(`${ARTICLE_SELECT} WHERE ${where} ORDER BY a.published_at DESC, a.id DESC LIMIT $${params.length}`, params);
  return {
    items: rows.slice(0, opts.limit).map(articleDTO),
    hasMore: rows.length > opts.limit,
    configured: newsConfigured(),
    simulated: config.dataMode === 'replay',
    sources: newsSources(),
  };
}

export async function getArticle(id: number) {
  const row = await queryOne(`${ARTICLE_SELECT} WHERE a.id = $1 AND a.provider = ANY($2::text[])`, [id, newsProvidersShown()]);
  if (!row) throw new HttpError(404, 'not_found', 'Không tìm thấy bài viết');
  return articleDTO(row);
}

/** Đội người dùng quan tâm: đội theo dõi trực tiếp + đội của cầu thủ theo dõi. */
export async function followedTeamIds(userId: number): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT target_id AS id FROM follows WHERE user_id = $1 AND target_type = 'team'
     UNION SELECT pl.team_id FROM follows f JOIN players pl ON pl.id = f.target_id
       WHERE f.user_id = $1 AND f.target_type = 'player' AND pl.team_id IS NOT NULL`,
    [userId],
  );
  return rows.map((r) => Number(r.id));
}
