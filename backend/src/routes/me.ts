import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/auth.js';
import { query, queryOne } from '../db/pool.js';
import { fanStats } from '../community/predictions.js';
import { followedTeamIds, listNews, newsConfigured } from '../news/newsService.js';
import { fcmEnabled } from '../notifications/fcm.js';
import { getProvider } from '../providers/index.js';
import { currentProvider, summaries } from '../services/fixtures.js';
import { playerIdentity } from '../services/playerIdentity.js';
import { archivedCalendar } from '../services/seasonCalendar.js';
import { archiveDemoEnabled, archiveNow, archiveSummary } from '../services/archiveDemo.js';
import { HttpError } from '../util/log.js';
import { userDTO } from './auth.js';
import { pageQuery } from './news.js';

export const meRouter = Router();
meRouter.use(requireAuth);

meRouter.get('/', async (req, res) => {
  const u = await queryOne('SELECT * FROM users WHERE id = $1', [req.user!.id]);
  if (!u) throw new HttpError(401, 'unauthorized', 'Tài khoản không còn tồn tại');
  res.json({ user: userDTO(u) });
});

/** Đánh dấu đã qua bước chọn đội/giải yêu thích ban đầu (kể cả khi bỏ qua) — mục 4. */
meRouter.post('/onboarded', async (req, res) => {
  await query('UPDATE users SET onboarded = TRUE WHERE id = $1', [req.user!.id]);
  res.status(204).end();
});

// ------------------------------------------------------------------ FR02: theo dõi yêu thích
meRouter.get('/follows', async (req, res) => {
  const teams = await query<any>(
    `SELECT t.id, t.name, t.short_name, t.country, t.logo_url, f.created_at FROM follows f JOIN teams t ON t.id = f.target_id
     WHERE f.user_id = $1 AND f.target_type = 'team' AND t.provider = $2 ORDER BY f.created_at`,
    [req.user!.id, currentProvider()],
  );
  const comps = await query<any>(
    `SELECT c.id, c.name, c.country, c.type, c.logo_url, f.created_at FROM follows f JOIN competitions c ON c.id = f.target_id
     WHERE f.user_id = $1 AND f.target_type = 'competition' AND c.provider = $2 ORDER BY f.created_at`,
    [req.user!.id, currentProvider()],
  );
  const players = await query<any>(
    `SELECT p.id, p.name, p.position, p.number, p.provider, p.provider_id, p.photo_url, t.id AS team_id, t.name AS team_name FROM follows f JOIN players p ON p.id = f.target_id
     LEFT JOIN teams t ON t.id = p.team_id
     WHERE f.user_id = $1 AND f.target_type = 'player' AND p.provider = $2 ORDER BY f.created_at`,
    [req.user!.id, currentProvider()],
  );
  res.json({
    teams: teams.map((t) => ({ id: t.id, name: t.name, shortName: t.short_name, country: t.country, logoUrl: t.logo_url })),
    competitions: comps.map((c) => ({ id: c.id, name: c.name, country: c.country, type: c.type, logoUrl: c.logo_url })),
    players: players.map(playerIdentity),
  });
});

const targetSchema = z.object({ type: z.enum(['team', 'competition', 'player']), id: z.coerce.number().int().positive() });

meRouter.put('/follows/:type/:id', async (req, res) => {
  const t = targetSchema.parse(req.params);
  const table = t.type === 'team' ? 'teams' : t.type === 'player' ? 'players' : 'competitions';
  const exists = await queryOne(`SELECT 1 FROM ${table} WHERE id = $1`, [t.id]);
  if (!exists) throw new HttpError(404, 'not_found', 'Đối tượng theo dõi không tồn tại');
  await query(`INSERT INTO follows (user_id, target_type, target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [req.user!.id, t.type, t.id]);
  res.status(204).end();
});

meRouter.delete('/follows/:type/:id', async (req, res) => {
  const t = targetSchema.parse(req.params);
  await query('DELETE FROM follows WHERE user_id = $1 AND target_type = $2 AND target_id = $3', [req.user!.id, t.type, t.id]);
  res.status(204).end();
});

/** Các trận liên quan tới mục yêu thích: đang diễn ra, sắp tới (14 ngày) và kết quả gần đây (7 ngày). */
meRouter.get('/follows/fixtures', async (req, res) => {
  const where = `f.provider = $1 AND c.supported AND EXISTS (
      SELECT 1 FROM follows fl WHERE fl.user_id = $2 AND (
        (fl.target_type = 'team' AND fl.target_id IN (f.home_team_id, f.away_team_id)) OR
        (fl.target_type = 'competition' AND fl.target_id = f.competition_id) OR
        (fl.target_type = 'player' AND EXISTS (SELECT 1 FROM players pl WHERE pl.id = fl.target_id AND pl.team_id IN (f.home_team_id, f.away_team_id)))))`;
  const p = [currentProvider(), req.user!.id];
  if (archiveDemoEnabled()) {
    const now = new Date(archiveNow());
    const rows = (await summaries(`${where} AND f.kickoff_at BETWEEN $3::timestamptz - interval '7 days' AND $3::timestamptz + interval '14 days'`,
      [...p, now], 'f.kickoff_at DESC, f.id DESC', 1000)).map((fixture) => archiveSummary(fixture, now.getTime()));
    return res.json({
      live: rows.filter((f) => f.status.group === 'live').slice(0, 30),
      upcoming: rows.filter((f) => ['scheduled', 'postponed'].includes(f.status.group)).reverse().slice(0, 30),
      recent: rows.filter((f) => ['finished', 'cancelled'].includes(f.status.group) && Date.parse(f.kickoffAt) <= now.getTime()).slice(0, 20),
    });
  }
  const calendar = await archivedCalendar();
  const live = calendar ? [] : await summaries(`${where} AND f.status_group = 'live'`, p, 'f.kickoff_at ASC', 30);
  const upcoming = calendar ? [] : await summaries(
    `${where} AND f.status_group IN ('scheduled','postponed') AND f.kickoff_at BETWEEN now() - interval '1 day' AND now() + interval '14 days'`,
    p,
    'f.kickoff_at ASC',
    30,
  );
  const recentUntil = calendar ? new Date(calendar.anchorAt) : new Date();
  const recent = await summaries(
    `${where} AND f.status_group IN ('finished','cancelled')
     AND f.kickoff_at > $3::timestamptz - interval '7 days' AND f.kickoff_at <= $3::timestamptz`,
    [...p, recentUntil],
    'f.kickoff_at DESC',
    20,
  );
  res.json({ live, upcoming, recent, archivedCalendar: calendar });
});

// ------------------------------------------------------------------ FR03: cấu hình thông báo
function prefsDTO(p: any) {
  return {
    enabled: p.enabled,
    preMatch: p.pre_match,
    preMatchMinutes: p.pre_match_minutes,
    kickoff: p.kickoff,
    goal: p.goal,
    redCard: p.red_card,
    fullTime: p.full_time,
    // Notion mục 5: thông báo tin tức về đội yêu thích (mặc định tắt)
    news: p.news,
    newsAvailable: newsConfigured(),
    // Chỉ hiển thị các loại sự kiện nguồn dữ liệu hỗ trợ
    supportedTypes: getProvider().supportedNotificationTypes(),
    pushConfigured: fcmEnabled(),
  };
}

meRouter.get('/notification-preferences', async (req, res) => {
  await query('INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [req.user!.id]);
  res.json(prefsDTO(await queryOne('SELECT * FROM notification_preferences WHERE user_id = $1', [req.user!.id])));
});

meRouter.put('/notification-preferences', async (req, res) => {
  const b = z
    .object({
      enabled: z.boolean().optional(),
      preMatch: z.boolean().optional(),
      preMatchMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional(),
      kickoff: z.boolean().optional(),
      goal: z.boolean().optional(),
      redCard: z.boolean().optional(),
      fullTime: z.boolean().optional(),
      news: z.boolean().optional(),
    })
    .parse(req.body);
  await query('INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [req.user!.id]);
  const row = await queryOne(
    `UPDATE notification_preferences SET
       enabled = COALESCE($2, enabled), pre_match = COALESCE($3, pre_match), pre_match_minutes = COALESCE($4, pre_match_minutes),
       kickoff = COALESCE($5, kickoff), goal = COALESCE($6, goal), red_card = COALESCE($7, red_card),
       full_time = COALESCE($8, full_time), news = COALESCE($9, news), updated_at = now()
     WHERE user_id = $1 RETURNING *`,
    [req.user!.id, b.enabled ?? null, b.preMatch ?? null, b.preMatchMinutes ?? null, b.kickoff ?? null, b.goal ?? null, b.redCard ?? null, b.fullTime ?? null, b.news ?? null],
  );
  res.json(prefsDTO(row));
});

// ------------------------------------------------------------------ Notion mục 4: tin về đội đang theo dõi
meRouter.get('/news', async (req, res) => {
  const q = pageQuery.parse(req.query);
  const teams = await followedTeamIds(req.user!.id);
  res.json(await listNews({ teamIds: teams, before: q.before ?? null, limit: q.limit }));
});

// ------------------------------------------------------------------ FR17: điểm dự đoán và huy hiệu
meRouter.get('/fan-stats', async (req, res) => {
  res.json(await fanStats(req.user!.id));
});

// ------------------------------------------------------------------ token push của thiết bị
meRouter.post('/devices', async (req, res) => {
  const b = z.object({ token: z.string().min(10).max(4096), platform: z.string().max(20).default('android') }).parse(req.body);
  await query(
    `INSERT INTO device_tokens (user_id, token, platform) VALUES ($1,$2,$3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, last_seen_at = now()`,
    [req.user!.id, b.token, b.platform],
  );
  res.status(204).end();
});
