import { Router } from 'express';
import { z } from 'zod';
import { getAnalyses } from '../analysis/analysisService.js';
import { llmConfigured } from '../analysis/llm.js';
import { cache } from '../cache.js';
import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { fcmEnabled } from '../notifications/fcm.js';
import { dataModeLabel, getProvider } from '../providers/index.js';
import { currentProvider, fixtureDetail, headToHead, staleInfo, summaries } from '../services/fixtures.js';
import { playerIdentity } from '../services/playerIdentity.js';
import { archivedCalendar } from '../services/seasonCalendar.js';
import { refreshSeason, type SeasonTarget } from '../services/seasonRefresh.js';
import { activeSeasons, seasonInPlay, standingsView } from '../services/seasonStandings.js';
import { archiveActiveFixture, archiveClockInfo, archiveDemoEnabled, archiveDetail, archiveNow, archiveSummary } from '../services/archiveDemo.js';
import { standoutPlayers } from '../services/standoutPlayers.js';
import { fetchDetailNow, refreshLiveForView } from '../sync/worker.js';
import { HttpError } from '../util/log.js';
import { foldVi } from '../util/text.js';

export const publicRouter = Router();

const idParam = z.coerce.number().int().positive();

function parseId(raw: string) {
  const r = idParam.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'bad_id', 'Mã không hợp lệ');
  return r.data;
}

const listTtl = () => (config.dataMode === 'replay' ? 5 : 30);

// ------------------------------------------------------------------ meta
publicRouter.get('/meta', async (_req, res) => {
  res.json({
    dataMode: config.dataMode,
    dataModeLabel: dataModeLabel(),
    isSimulated: config.dataMode === 'replay',
    supportedNotificationTypes: getProvider().supportedNotificationTypes(),
    aiConfigured: llmConfigured(),
    pushConfigured: fcmEnabled(),
    serverTime: new Date().toISOString(),
    archivedCalendar: await archivedCalendar(),
    archiveDemo: archiveClockInfo(),
  });
});

// ------------------------------------------------------------------ FR04: lịch thi đấu và kết quả theo ngày
const STATUS_FILTER: Record<string, string> = {
  all: 'TRUE',
  live: `f.status_group = 'live'`,
  upcoming: `f.status_group = 'scheduled'`,
  finished: `f.status_group = 'finished'`,
  postponed_cancelled: `f.status_group IN ('postponed','cancelled')`,
};

const ARCHIVE_STATUS_GROUPS = {
  all: [],
  live: ['live'],
  upcoming: ['scheduled'],
  finished: ['finished'],
  postponed_cancelled: ['postponed', 'cancelled'],
};

publicRouter.get('/fixtures', async (req, res) => {
  const q = z
    .object({
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
      status: z.enum(['all', 'live', 'upcoming', 'finished', 'postponed_cancelled']).default('all'),
      competitionId: z.coerce.number().int().positive().optional(),
    })
    .parse(req.query);
  const from = new Date(q.from);
  const to = new Date(q.to);
  if (!(to > from) || to.getTime() - from.getTime() > 3 * 86400_000) throw new HttpError(400, 'bad_range', 'Khoảng thời gian không hợp lệ (tối đa 3 ngày)');

  const key = `fixtures:list:${currentProvider()}:${from.toISOString()}:${to.toISOString()}:${q.status}:${q.competitionId ?? ''}`;
  const demo = archiveDemoEnabled();
  const cached = demo ? null : await cache.getJson<any>(key);
  if (cached) return res.json(cached);

  const params: unknown[] = [currentProvider(), from, to];
  let where = `f.provider = $1 AND c.supported AND f.kickoff_at >= $2 AND f.kickoff_at < $3 AND ${demo ? 'TRUE' : STATUS_FILTER[q.status]}`;
  if (q.competitionId) {
    params.push(q.competitionId);
    where += ` AND f.competition_id = $${params.length}`;
  }
  const saved = await summaries(where, params, 'c.id ASC, f.kickoff_at ASC, f.id ASC', 1000);
  const now = archiveNow();
  const list = demo ? saved.map((fixture) => archiveSummary(fixture, now))
    .filter((fixture) => q.status === 'all' || ARCHIVE_STATUS_GROUPS[q.status].includes(fixture.status.group)) : saved;
  const groups: { competition: (typeof list)[number]['competition']; fixtures: typeof list }[] = [];
  for (const fx of list) {
    let g = groups.find((x) => x.competition.id === fx.competition.id);
    if (!g) {
      g = { competition: fx.competition, fixtures: [] };
      groups.push(g);
    }
    g.fixtures.push(fx);
  }
  const body = { groups, total: list.length, generatedAt: new Date().toISOString() };
  if (!demo) await cache.setJson(key, body, listTtl());
  res.json(body);
});

// ------------------------------------------------------------------ FR06: chi tiết trận
publicRouter.get('/fixtures/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const playback = archiveDetail(id);
  if (playback) return res.json(playback);
  const head = await queryOne<{ data_version: number; has_detail: boolean; status_group: string; synced_at: Date | null }>(
    'SELECT data_version, has_detail, status_group, synced_at FROM fixtures WHERE id = $1',
    [id],
  );
  if (!head) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  if (!archiveDemoEnabled() && (!head.has_detail || currentProvider() === 'pitchapi') && head.status_group !== 'scheduled') {
    await Promise.race([fetchDetailNow(id), new Promise((r) => setTimeout(r, 5000))]);
  }
  const fresh = await queryOne<{ data_version: number }>('SELECT data_version FROM fixtures WHERE id = $1', [id]);
  const key = `fixture:${id}:detail:source:v${fresh!.data_version}`;
  let dto = await cache.getJson<Awaited<ReturnType<typeof fixtureDetail>>>(key);
  if (!dto) {
    dto = await fixtureDetail(id);
    if (dto) await cache.setJson(key, dto, 300);
  }
  if (!dto) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  // Cờ dữ liệu cũ phụ thuộc thời gian → luôn tính lại
  const now = await queryOne<{ synced_at: Date | null; status_group: any }>('SELECT synced_at, status_group FROM fixtures WHERE id=$1', [id]);
  const st = staleInfo(now!.status_group, now!.synced_at);
  res.json({ ...dto, syncedAt: now!.synced_at?.toISOString() ?? null, stale: st.stale, staleReason: st.reason });
});

publicRouter.get('/fixtures/:id/h2h', async (req, res) => {
  const id = parseId(req.params.id);
  if (archiveDemoEnabled()) {
    const data = await headToHead(id, new Date(archiveNow()));
    if (!data) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
    return res.json(data);
  }
  const key = `fixture:${id}:h2h:v2`;
  const cached = await cache.getJson(key);
  if (cached) return res.json(cached);
  const data = await headToHead(id, undefined, true);
  if (!data) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  await cache.setJson(key, data, data.headToHead.source ? 900 : 120);
  res.json(data);
});

publicRouter.get('/fixtures/:id/analysis', async (req, res) => {
  const id = parseId(req.params.id);
  if (archiveActiveFixture(id)) return res.json({ items: [], aiConfigured: false });
  res.json(await getAnalyses(id));
});

// ------------------------------------------------------------------ FR08: giải đấu
function requestedSeason(raw: unknown) {
  if (raw === undefined) return null;
  const result = idParam.safeParse(raw);
  if (typeof raw !== 'string' || !result.success) throw new HttpError(400, 'bad_season', 'Mã mùa giải không hợp lệ');
  return result.data;
}

async function competitionRow(id: number, seasonId: number | null) {
  const c = await queryOne<any>(
    `SELECT c.*, s.id AS season_id, s.label AS season_label, s.year AS season_year, s.start_date, s.end_date, s.is_current
     FROM competitions c
     LEFT JOIN LATERAL (SELECT * FROM seasons WHERE competition_id = c.id AND ($3::bigint IS NULL OR id = $3)
                        ORDER BY is_current DESC, year DESC LIMIT 1) s ON TRUE
     WHERE c.id = $1 AND c.provider = $2`,
    [id, currentProvider(), seasonId],
  );
  if (!c) throw new HttpError(404, 'not_found', 'Không tìm thấy giải đấu');
  if (seasonId !== null && !c.season_id) throw new HttpError(404, 'season_not_found', 'Không tìm thấy mùa này trong giải đấu');
  return c;
}

function competitionDTO(c: any) {
  return {
    id: c.id,
    name: c.name,
    country: c.country,
    type: c.type,
    logoUrl: c.logo_url,
    hasStandings: c.has_standings,
    supported: c.supported,
    season: c.season_id ? seasonDTO({ id: c.season_id, label: c.season_label, year: c.season_year, start_date: c.start_date, end_date: c.end_date }) : null,
  };
}

function seasonDTO(s: { id: number; label: string; year: number; start_date: Date | null; end_date: Date | null }) {
  return { id: s.id, label: s.label, year: s.year,
    startDate: s.start_date ? new Date(s.start_date).toISOString().slice(0, 10) : null,
    endDate: s.end_date ? new Date(s.end_date).toISOString().slice(0, 10) : null };
}

publicRouter.get('/competitions', async (_req, res) => {
  const rows = await query<any>(
    `SELECT c.*, s.id AS season_id, s.label AS season_label, s.year AS season_year, s.start_date, s.end_date
     FROM competitions c
     LEFT JOIN LATERAL (SELECT * FROM seasons WHERE competition_id = c.id ORDER BY is_current DESC, year DESC LIMIT 1) s ON TRUE
     WHERE c.provider = $1 AND c.supported ORDER BY c.type DESC, c.id`,
    [currentProvider()],
  );
  res.json({ items: rows.map(competitionDTO) });
});

publicRouter.get('/competitions/:id', async (req, res) => {
  const c = await competitionRow(parseId(req.params.id), requestedSeason(req.query.seasonId));
  const seasons = await query<Parameters<typeof seasonDTO>[0]>(
    'SELECT id, label, year, start_date, end_date FROM seasons WHERE competition_id = $1 ORDER BY is_current DESC, year DESC LIMIT 2', [c.id],
  );
  const teams = c.season_id
    ? await query<any>(
        `SELECT t.id, t.name, t.short_name, t.logo_url FROM season_teams st JOIN teams t ON t.id = st.team_id
         WHERE st.season_id = $1 ORDER BY t.name`,
        [c.season_id],
      )
    : [];
  res.json({
    competition: competitionDTO(c),
    seasons: seasons.map(seasonDTO),
    teams: teams.map((t) => ({ id: t.id, name: t.name, shortName: t.short_name, logoUrl: t.logo_url })),
  });
});

publicRouter.get('/competitions/:id/fixtures', async (req, res) => {
  const c = await competitionRow(parseId(req.params.id), requestedSeason(req.query.seasonId));
  const list = c.season_id ? await summaries('f.season_id = $1', [c.season_id], 'f.kickoff_at ASC, f.id ASC', 1000) : [];
  const rounds = new Map<string, { round: string | null; fixtures: typeof list }>();
  const asOf = archiveNow();
  for (const fx of list) {
    // Lịch PitchAPI có thể chỉ có ngày đá. Nhóm theo ngày để mở đúng đoạn lịch hiện tại.
    const key = c.provider === 'pitchapi' ? fx.kickoffAt.slice(0, 10) : fx.round ?? '';
    let r = rounds.get(key);
    if (!r) {
      r = { round: c.provider === 'pitchapi' ? null : fx.round, fixtures: [] };
      rounds.set(key, r);
    }
    r.fixtures.push(archiveSummary(fx, asOf));
  }
  res.json({ season: competitionDTO(c).season, rounds: [...rounds.values()] });
});

publicRouter.get('/competitions/:id/standout', async (req, res) => {
  const c = await competitionRow(parseId(req.params.id), requestedSeason(req.query.seasonId));
  const live = !!c.season_id && !archiveDemoEnabled() && (await activeSeasons([c.season_id])).has(c.season_id);
  if (c.season_id && !archiveDemoEnabled()) {
    if (live) await refreshLiveForView();
    await refreshSeason('leaders', { competitionId: c.provider_id, seasonId: c.season_id, year: c.season_year, current: c.is_current }, { live });
  }
  res.json({ items: c.season_id ? await standoutPlayers({ seasonId: c.season_id }) : [], liveUpdates: live });
});

async function competitionStandings(c: Awaited<ReturnType<typeof competitionRow>>) {
  if (!c.has_standings || !c.season_id) {
    return { available: false, reason: c.has_standings ? 'no_data' : 'format', groups: [], updatedAt: null, liveUpdates: false };
  }
  const live = !archiveDemoEnabled() && (await activeSeasons([c.season_id])).has(c.season_id);
  if (live) await refreshLiveForView();
  if (!archiveDemoEnabled()) await refreshSeason('standings', {
    competitionId: c.provider_id, seasonId: c.season_id, year: c.season_year, current: c.is_current,
  }, { live });
  return standingsView(c.season_id, c.type, live);
}

publicRouter.get('/competitions/:id/standings', async (req, res) => {
  res.json(await competitionStandings(await competitionRow(parseId(req.params.id), requestedSeason(req.query.seasonId))));
});

publicRouter.get('/fixtures/:id/standings', async (req, res) => {
  const row = await queryOne<{ competition_id: number; season_id: number | null }>(
    'SELECT competition_id, season_id FROM fixtures WHERE id=$1 AND provider=$2', [parseId(req.params.id), currentProvider()],
  );
  if (!row) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  if (!row.season_id) return res.json({ available: false, reason: 'no_data', groups: [], updatedAt: null });
  res.json(await competitionStandings(await competitionRow(row.competition_id, row.season_id)));
});

// ------------------------------------------------------------------ FR08: đội bóng
publicRouter.get('/teams/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const t = await queryOne<any>('SELECT * FROM teams WHERE id = $1 AND provider = $2', [id, currentProvider()]);
  if (!t) throw new HttpError(404, 'not_found', 'Không tìm thấy đội bóng');
  const comps = await query<any>(
    `SELECT DISTINCT c.id, c.name, c.type FROM season_teams st JOIN seasons s ON s.id = st.season_id
     JOIN competitions c ON c.id = s.competition_id WHERE st.team_id = $1 AND c.supported ORDER BY c.id`,
    [id],
  );
  const seasons = await query<SeasonTarget & { name: string; label: string; type: string; id: number }>(
    `SELECT c.provider_id AS "competitionId", s.year, s.id AS "seasonId", s.is_current AS current,
      c.id, c.name, c.type, s.label FROM season_teams st JOIN seasons s ON s.id=st.season_id
      JOIN competitions c ON c.id=s.competition_id WHERE st.team_id=$1 AND c.supported AND c.has_standings AND s.is_current ORDER BY c.id`, [id]);
  const playing = !archiveDemoEnabled() && seasons.length ? await activeSeasons(seasons.map((s) => s.seasonId), id) : new Set<number>();
  if (playing.size) await refreshLiveForView();
  const seasonStats = (await Promise.all(seasons.map(async (season) => {
    const live = playing.has(season.seasonId);
    if (!archiveDemoEnabled()) await refreshSeason('standings', season, { live });
    const table = await standingsView(season.seasonId, season.type, live);
    const group = table.groups.find((g) => g.rows.some((r) => r.team.id === id));
    const entry = group?.rows.find((r) => r.team.id === id);
    if (!entry) return null;
    const { team: _team, goalDiff: _goalDiff, form: _form, ...stats } = entry;
    return { ...stats, competitionId: season.id, competitionName: season.name, season: season.label,
      provisional: group?.provisional ?? false };
  }))).filter((entry) => entry !== null);
  const players = await query<any>('SELECT * FROM players WHERE team_id = $1 ORDER BY number NULLS LAST, name', [id]);

  const standout = await standoutPlayers({ teamId: id });
  res.json({
    team: {
      id: t.id,
      name: t.name,
      shortName: t.short_name,
      country: t.country,
      founded: t.founded,
      venue: { name: t.venue_name, city: t.venue_city },
      logoUrl: t.logo_url,
    },
    competitions: comps.map((c) => ({ id: c.id, name: c.name, type: c.type })),
    seasonStats,
    liveUpdates: playing.size > 0,
    standout,
    standoutScope: 'Mùa giải hiện tại, các trận đã kết thúc thuộc giải được hỗ trợ',
    squad: {
      available: players.length > 0,
      players: players.map((p) => ({ ...playerIdentity(p), nationality: p.nationality, age: p.age })),
    },
  });
});

publicRouter.get('/teams/:id/fixtures', async (req, res) => {
  const id = parseId(req.params.id);
  const base = `f.provider = $1 AND c.supported AND (f.home_team_id = $2 OR f.away_team_id = $2)`;
  if (archiveDemoEnabled()) {
    const asOf = archiveNow();
    const fixtures = (await summaries(base, [currentProvider(), id], 'f.kickoff_at DESC, f.id DESC', 1000))
      .map((fixture) => archiveSummary(fixture, asOf));
    const upcoming = fixtures.filter((f) => ['live', 'scheduled', 'postponed'].includes(f.status.group)).reverse().slice(0, 15);
    const results = fixtures.filter((f) => ['finished', 'cancelled'].includes(f.status.group)).slice(0, 15);
    return res.json({ upcoming, results });
  }
  const active = await queryOne(`SELECT 1 FROM fixtures f WHERE f.provider=$1 AND (f.home_team_id=$2 OR f.away_team_id=$2)
    AND (${seasonInPlay}) LIMIT 1`, [currentProvider(), id]);
  if (active) await refreshLiveForView();
  const upcoming = await summaries(`${base} AND f.status_group IN ('scheduled','live','postponed')`, [currentProvider(), id], 'f.kickoff_at ASC', 15);
  const results = await summaries(`${base} AND f.status_group IN ('finished','cancelled')`, [currentProvider(), id], 'f.kickoff_at DESC', 15);
  res.json({ upcoming, results });
});

// ------------------------------------------------------------------ FR05: tìm kiếm đội bóng và giải đấu
publicRouter.get('/search', async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2, 'Nhập ít nhất 2 ký tự').max(60) }).parse(req.query);
  const term = `%${foldVi(q).replace(/[%_]/g, '')}%`;
  const teams = await query<any>(
    `SELECT id, name, short_name, country, logo_url FROM teams WHERE provider = $1 AND (search_name LIKE $2 OR lower(short_name) LIKE $2)
     ORDER BY name LIMIT 20`,
    [currentProvider(), term],
  );
  const comps = await query<any>(
    `SELECT id, name, country, type, logo_url FROM competitions WHERE provider = $1 AND supported AND search_name LIKE $2 ORDER BY name LIMIT 20`,
    [currentProvider(), term],
  );
  // FR05 (P1): tìm cầu thủ
  const players = await query<any>(
    `SELECT p.id, p.name, p.position, p.number, p.provider, p.provider_id, p.photo_url, t.id AS team_id, t.name AS team_name FROM players p
     LEFT JOIN teams t ON t.id = p.team_id WHERE p.provider = $1 AND p.search_name LIKE $2 ORDER BY p.name LIMIT 20`,
    [currentProvider(), term],
  );
  res.json({
    query: q,
    players: players.map(playerIdentity),
    teams: teams.map((t) => ({ id: t.id, name: t.name, shortName: t.short_name, country: t.country, logoUrl: t.logo_url })),
    competitions: comps.map((c) => ({ id: c.id, name: c.name, country: c.country, type: c.type, logoUrl: c.logo_url })),
  });
});

