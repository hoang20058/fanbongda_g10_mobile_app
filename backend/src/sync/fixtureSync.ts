import pg from 'pg';
import { Db, pool, query, queryOne, tx } from '../db/pool.js';
import { saveFixtureLink } from '../providers/bsdIdentity.js';
import {
  NCompetition,
  NEvent,
  NFixture,
  NFixtureDetail,
  NPlayer,
  NPlayerHeatmap,
  NPlayerMatchStat,
  NSeasonLeader,
  NShot,
  NStandingRow,
  NStat,
  NTeam,
  ProviderName,
  StatusGroup,
  statusGroupOf,
} from '../providers/types.js';
import { foldVi, sha1, stableStringify } from '../util/text.js';

/**
 * Chuẩn hóa → đối chiếu → lưu bền vững (mục 8: "worker lấy dữ liệu từ API → kiểm tra và
 * chuẩn hóa → lưu thay đổi cần thiết vào PostgreSQL").
 *
 * Quy tắc chính:
 *  - BR04: nhận diện sự kiện bằng mã nguồn hoặc dấu vân tay; snapshot không đổi → không tạo gì mới.
 *  - BR03: sự kiện biến mất khỏi nguồn → đánh dấu "cancelled" (không xóa) để giữ lịch sử.
 *          Nguồn sửa phút/chi tiết → cập nhật sự kiện cũ, không coi là sự kiện mới.
 */

export interface EventRow {
  id: number;
  fixture_id: number;
  event_key: string;
  type: string;
  detail: string;
  detail_raw: string | null;
  comment: string | null;
  minute: number;
  extra_minute: number | null;
  team_id: number | null;
  player_name: string | null;
  assist_name: string | null;
  status: 'active' | 'cancelled';
  first_seen_version: number;
  last_seen_version: number;
}

export interface ApplyResult {
  fixtureId: number;
  changed: boolean;
  version: number;
  firstDetail: boolean;
  statusFrom: StatusGroup | null;
  statusTo: StatusGroup;
  statusCodeFrom: string | null;
  statusCodeTo: string;
  elapsedFrom: number | null;
  elapsedTo: number | null;
  scoreBefore: [number | null, number | null];
  scoreAfter: [number | null, number | null];
  kickoffChanged: boolean;
  newEvents: EventRow[];
  cancelledEvents: EventRow[];
  correctedEvents: EventRow[];
  duplicatesCollapsed: number;
}

// ------------------------------------------------------------------ đội, giải, mùa

const teamIdCache = new Map<string, number>();

export function clearIdCaches() {
  teamIdCache.clear();
}

export async function upsertTeam(provider: ProviderName, t: NTeam, db: Db = pool, force = false): Promise<number> {
  const cacheKey = `${provider}:${t.providerId}`;
  const cached = teamIdCache.get(cacheKey);
  if (cached && !force) return cached;
  const row = await queryOne<{ id: number }>(
    `INSERT INTO teams (provider, provider_id, name, search_name, short_name, country, founded, venue_name, venue_city, logo_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (provider, provider_id) DO UPDATE SET
       name = EXCLUDED.name,
       search_name = EXCLUDED.search_name,
       short_name = COALESCE(EXCLUDED.short_name, teams.short_name),
       country = COALESCE(EXCLUDED.country, teams.country),
       founded = COALESCE(EXCLUDED.founded, teams.founded),
       venue_name = COALESCE(EXCLUDED.venue_name, teams.venue_name),
       venue_city = COALESCE(EXCLUDED.venue_city, teams.venue_city),
       logo_url = COALESCE(EXCLUDED.logo_url, teams.logo_url)
     RETURNING id`,
    [provider, t.providerId, t.name, foldVi(t.name), t.shortName, t.country, t.founded, t.venueName, t.venueCity, t.logoUrl],
    db,
  );
  teamIdCache.set(cacheKey, row!.id);
  return row!.id;
}

export async function upsertCompetition(
  provider: ProviderName,
  c: NCompetition,
): Promise<{ competitionId: number; seasonIds: Map<number, number>; supported: boolean }> {
  const comp = await queryOne<{ id: number; supported: boolean }>(
    `INSERT INTO competitions (provider, provider_id, name, search_name, country, type, logo_url, has_standings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (provider, provider_id) DO UPDATE SET
       name = EXCLUDED.name, search_name = EXCLUDED.search_name, country = EXCLUDED.country,
       type = EXCLUDED.type, logo_url = COALESCE(EXCLUDED.logo_url, competitions.logo_url),
       has_standings = EXCLUDED.has_standings
     RETURNING id, supported`,
    [provider, c.providerId, c.name, foldVi(c.name), c.country, c.type, c.logoUrl, c.hasStandings],
  );
  const seasonIds = new Map<number, number>();
  const current = c.seasons.find((s) => s.current);
  if (provider === 'pitchapi' && current) {
    await query('UPDATE seasons SET is_current = FALSE WHERE competition_id = $1 AND year <> $2 AND is_current', [comp!.id, current.year]);
  }
  for (const s of c.seasons) {
    const row = await queryOne<{ id: number }>(
      `INSERT INTO seasons (competition_id, year, label, start_date, end_date, is_current)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (competition_id, year) DO UPDATE SET
         label = EXCLUDED.label, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, is_current = EXCLUDED.is_current
       RETURNING id`,
      [comp!.id, s.year, s.label, s.startDate, s.endDate, s.current],
    );
    seasonIds.set(s.year, row!.id);
  }
  return { competitionId: comp!.id, seasonIds, supported: comp!.supported };
}

export async function upsertSeasonTeams(provider: ProviderName, seasonId: number, teams: NTeam[]) {
  for (const t of teams) {
    const id = await upsertTeam(provider, t, pool, true);
    await query(`INSERT INTO season_teams (season_id, team_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [seasonId, id]);
  }
}

export async function upsertSquad(provider: ProviderName, teamId: number, players: NPlayer[]) {
  for (const p of players) {
    await query(
      `INSERT INTO players (provider, provider_id, team_id, name, search_name, position, number, nationality, age, photo_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (provider, provider_id) DO UPDATE SET
         team_id = EXCLUDED.team_id, name = EXCLUDED.name, search_name = EXCLUDED.search_name, position = EXCLUDED.position,
         number = COALESCE(EXCLUDED.number, players.number), nationality = COALESCE(EXCLUDED.nationality, players.nationality),
         age = COALESCE(EXCLUDED.age, players.age), photo_url = COALESCE(players.photo_url, EXCLUDED.photo_url)`,
      [provider, p.providerId, teamId, p.name, foldVi(p.name), p.position, p.number, p.nationality, p.age, p.photoUrl ?? null],
    );
  }
}

export async function replaceStandings(provider: ProviderName, seasonId: number, rows: NStandingRow[]) {
  await tx(async (c) => {
    await c.query('DELETE FROM standings WHERE season_id = $1', [seasonId]);
    for (const r of rows) {
      const teamId = await upsertTeam(provider, r.team, c);
      await c.query(
        `INSERT INTO standings (season_id, team_id, group_name, rank, points, played, win, draw, lose, goals_for, goals_against, form, source_live)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [seasonId, teamId, r.group, r.rank, r.points, r.played, r.win, r.draw, r.lose, r.goalsFor, r.goalsAgainst, r.form, r.live ?? false],
      );
    }
  });
}

// ------------------------------------------------------------------ trận đấu (dữ liệu lịch)

interface FixtureRow {
  id: number;
  status_group: StatusGroup;
  status_code: string;
  kickoff_at: Date;
  home_goals: number | null;
  away_goals: number | null;
  elapsed: number | null;
  data_version: number;
  snapshot_hash: string | null;
  has_detail: boolean;
  changed_at: Date;
  ht_home: number | null;
  ht_away: number | null;
  ft_home: number | null;
  ft_away: number | null;
}

export interface BasicUpsertResult {
  fixtureId: number;
  inserted: boolean;
  changed: boolean;
  kickoffChanged: boolean;
  statusFrom: StatusGroup | null;
  statusTo: StatusGroup;
}

/**
 * Cập nhật trận từ danh sách lịch. Với trận đang diễn ra, trạng thái và tỉ số do luồng
 * chi tiết (applyFixtureDetail) quản lý để timeline, tỉ số và thông báo luôn khớp nhau.
 */
export async function upsertFixtureBasic(
  provider: ProviderName,
  f: NFixture,
  competitionId: number,
  seasonId: number | null,
  reconciliationStartedAt?: Date,
): Promise<BasicUpsertResult> {
  return tx(async (c) => {
    const homeId = await upsertTeam(provider, f.home, c);
    const awayId = await upsertTeam(provider, f.away, c);
    const group = statusGroupOf(f.statusCode);
    const existing = await queryOne<FixtureRow>(
      `SELECT id, status_group, status_code, kickoff_at, home_goals, away_goals, ht_home, ht_away, ft_home, ft_away, elapsed, changed_at, data_version, snapshot_hash, has_detail
       FROM fixtures WHERE provider = $1 AND provider_id = $2 FOR UPDATE`,
      [provider, f.providerId],
      c,
    );
    if (!existing) {
      const row = await queryOne<{ id: number }>(
        `INSERT INTO fixtures (provider, provider_id, competition_id, season_id, round, kickoff_at, status_code, status_group,
           elapsed, elapsed_extra, home_team_id, away_team_id, home_goals, away_goals, ht_home, ht_away, ft_home, ft_away,
           venue_name, venue_city, referee, data_version, synced_at, changed_at, started_at, finished_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,1,now(),now(),
           CASE WHEN $8 = 'live' THEN now() WHEN $8 = 'finished' THEN $6::timestamptz ELSE NULL END,
           CASE WHEN $8 = 'finished' THEN $6::timestamptz + interval '115 minutes' ELSE NULL END)
         RETURNING id`,
        [
          provider, f.providerId, competitionId, seasonId, f.round, f.kickoffAt, f.statusCode, group, f.elapsed, f.elapsedExtra,
          homeId, awayId, f.homeGoals, f.awayGoals, f.htHome, f.htAway, f.ftHome, f.ftAway, f.venueName, f.venueCity, f.referee,
        ],
        c,
      );
      if (f.bsdLink) await saveFixtureLink(f.providerId, f.bsdLink, 'bsd', c);
      return { fixtureId: row!.id, inserted: true, changed: true, kickoffChanged: false, statusFrom: null, statusTo: group };
    }

    if (reconciliationStartedAt && (existing.changed_at > reconciliationStartedAt ||
      (existing.status_group === 'finished' && group !== 'finished' && group !== 'cancelled') ||
      (existing.status_group === 'live' && group === 'scheduled') ||
      (existing.status_group === 'live' && group === 'live' && existing.elapsed !== null && f.elapsed !== null && existing.elapsed > f.elapsed))) {
      if (f.bsdLink) await saveFixtureLink(f.providerId, f.bsdLink, 'bsd', c);
      return { fixtureId: existing.id, inserted: false, changed: false, kickoffChanged: false,
        statusFrom: existing.status_group, statusTo: existing.status_group };
    }

    if (reconciliationStartedAt && group === existing.status_group && (group === 'live' || group === 'finished')) {
      f = { ...f, elapsed: f.elapsed ?? existing.elapsed, homeGoals: f.homeGoals ?? existing.home_goals,
        awayGoals: f.awayGoals ?? existing.away_goals, ftHome: f.ftHome ?? existing.ft_home, ftAway: f.ftAway ?? existing.ft_away };
    }

    const kickoffChanged = existing.kickoff_at.getTime() !== new Date(f.kickoffAt).getTime();
    const ownedByLiveSync = !reconciliationStartedAt && (existing.status_group === 'live' || group === 'live');
    const statusChanged = !ownedByLiveSync && (existing.status_code !== f.statusCode);
    const scoreChanged = !ownedByLiveSync && (existing.home_goals !== f.homeGoals || existing.away_goals !== f.awayGoals);
    const recoveredScoreChanged = !!reconciliationStartedAt && (existing.elapsed !== f.elapsed ||
      existing.ft_home !== f.ftHome || existing.ft_away !== f.ftAway ||
      (f.htHome !== null && existing.ht_home !== f.htHome) || (f.htAway !== null && existing.ht_away !== f.htAway));
    const changed = kickoffChanged || statusChanged || scoreChanged || recoveredScoreChanged;

    if (reconciliationStartedAt && !changed) {
      if (f.bsdLink) await saveFixtureLink(f.providerId, f.bsdLink, 'bsd', c);
      return { fixtureId: existing.id, inserted: false, changed: false, kickoffChanged: false,
        statusFrom: existing.status_group, statusTo: existing.status_group };
    }

    if (ownedByLiveSync) {
      await c.query(
        `UPDATE fixtures SET kickoff_at = $2, round = $3, venue_name = COALESCE($4, venue_name),
           venue_city = COALESCE($5, venue_city), referee = COALESCE($6, referee), synced_at = now(),
           data_version = data_version + $7::int, changed_at = CASE WHEN $7::int = 1 THEN now() ELSE changed_at END
         WHERE id = $1`,
        [existing.id, f.kickoffAt, f.round, f.venueName, f.venueCity, f.referee, kickoffChanged ? 1 : 0],
      );
    } else {
      await c.query(
        `UPDATE fixtures SET started_at = CASE WHEN $5 IN ('live','finished') THEN COALESCE(started_at,
             CASE WHEN $18::boolean THEN LEAST(now(), $2::timestamptz) WHEN $5 = 'live' OR status_group = 'live' THEN now() ELSE kickoff_at END) ELSE started_at END,
           finished_at = CASE WHEN $5 = 'finished' THEN COALESCE(finished_at,
             CASE WHEN $18::boolean THEN LEAST(now(), $2::timestamptz + interval '115 minutes')
                  WHEN status_group = 'live' THEN now() ELSE kickoff_at + interval '115 minutes' END) ELSE finished_at END,
           kickoff_at = $2, round = $3, status_code = $4, status_group = $5, elapsed = $6, elapsed_extra = $7,
           home_goals = $8, away_goals = $9,
           ht_home = CASE WHEN $18::boolean THEN COALESCE($10, ht_home) ELSE $10 END,
           ht_away = CASE WHEN $18::boolean THEN COALESCE($11, ht_away) ELSE $11 END, ft_home = $12, ft_away = $13,
           venue_name = COALESCE($14, venue_name), venue_city = COALESCE($15, venue_city), referee = COALESCE($16, referee),
           synced_at = now(), data_version = data_version + $17::int,
           snapshot_hash = CASE WHEN $18::boolean THEN NULL ELSE snapshot_hash END,
           changed_at = CASE WHEN $17::int = 1 THEN now() ELSE changed_at END
         WHERE id = $1`,
        [
          existing.id, f.kickoffAt, f.round, f.statusCode, group, f.elapsed, f.elapsedExtra, f.homeGoals, f.awayGoals,
          f.htHome, f.htAway, f.ftHome, f.ftAway, f.venueName, f.venueCity, f.referee, changed ? 1 : 0, !!reconciliationStartedAt,
        ],
      );
    }
    if (f.bsdLink) await saveFixtureLink(f.providerId, f.bsdLink, 'bsd', c);
    return {
      fixtureId: existing.id,
      inserted: false,
      changed,
      kickoffChanged,
      statusFrom: existing.status_group,
      statusTo: ownedByLiveSync ? existing.status_group : group,
    };
  });
}

// ------------------------------------------------------------------ chi tiết trận + đối chiếu sự kiện

function detailCategory(e: NEvent): string {
  if (e.type === 'GOAL') return e.detail === 'MISSED_PENALTY' ? 'missed' : 'goal';
  if (e.type === 'SUBST') return 'subst';
  return e.detail;
}

export async function replaceSeasonLeaders(provider: ProviderName, seasonId: number, rows: NSeasonLeader[]) {
  await tx(async (c) => {
    for (const category of new Set(rows.map((row) => row.category))) {
      await c.query('DELETE FROM bsd_season_leaders WHERE season_id=$1 AND category=$2', [seasonId, category]);
    }
    for (const row of rows) {
      const teamId = await upsertTeam(provider, row.team, c);
      const playerId = await upsertPitchPlayer(c, teamId, row.player.providerId, row.player);
      if (playerId) await c.query(`INSERT INTO bsd_season_leaders (season_id,category,rank,player_id,team_id,value,matches)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, [seasonId, row.category, row.rank, playerId, teamId, row.value, row.matches]);
    }
  });
}

function playerKey(e: NEvent): string {
  return e.playerProviderId ?? foldVi(e.playerName ?? '');
}

/** Danh tính "bền" của sự kiện, không gồm phút (dùng để nhận ra bản đính chính). */
function identityOf(e: NEvent): string {
  return [e.type, detailCategory(e), e.teamProviderId, playerKey(e), e.type === 'SUBST' ? foldVi(e.assistName ?? '') : ''].join('|');
}

/** BR04: mã nguồn nếu có, nếu không là dấu vân tay; không dùng riêng phút làm khóa. */
export function eventKeyOf(e: NEvent): string {
  if (e.providerEventId) return `p:${e.providerEventId}`;
  return `f:${sha1(`${identityOf(e)}|${e.minute}|${e.extraMinute ?? ''}`).slice(0, 20)}`;
}

interface IncomingEvent {
  key: string;
  identity: string;
  e: NEvent;
}

function normalizeEvents(events: NEvent[]): { list: IncomingEvent[]; duplicates: number } {
  const byKey = new Map<string, IncomingEvent>();
  let duplicates = 0;
  for (const e of events) {
    const key = eventKeyOf(e);
    if (byKey.has(key)) {
      duplicates++;
      continue;
    }
    byKey.set(key, { key, identity: identityOf(e), e });
  }
  const list = [...byKey.values()].sort((a, b) => a.e.minute - b.e.minute || (a.e.extraMinute ?? 0) - (b.e.extraMinute ?? 0) || a.key.localeCompare(b.key));
  return { list, duplicates };
}

function snapshotHash(d: NFixtureDetail, events: IncomingEvent[] | null): string {
  const f = d.fixture;
  return sha1(
    stableStringify({
      f: [f.kickoffAt, f.statusCode, f.elapsed, f.elapsedExtra, f.homeGoals, f.awayGoals, f.htHome, f.htAway, f.ftHome, f.ftAway, f.venueName, f.referee],
      e: events?.map((x) => [x.key, x.e.detailRaw, x.e.comment, x.e.assistName]) ?? null,
      s: d.stats ? [...d.stats].sort((a, b) => a.key.localeCompare(b.key)) : null,
      l: d.lineups,
      p: d.players ?? null,
      sh: d.shots ?? null,
      hm: d.heatmaps ?? null,
      source: d.source ?? null,
      ratingSource: d.ratingSource,
      coordinatesSource: d.coordinatesSource,
      ...(d.formatVersion === undefined ? {} : { formatVersion: d.formatVersion }),
    }),
  );
}

export async function applyFixtureDetail(
  provider: ProviderName,
  d: NFixtureDetail,
  competitionId: number,
  seasonId: number | null,
  ratingSource = 'Nhà cung cấp dữ liệu',
  coordsLabel: string | null = null,
): Promise<ApplyResult> {
  // Đảm bảo trận đã tồn tại (ví dụ lần đầu chạy, worker lấy chi tiết trước lịch)
  let existingId = await queryOne<{ id: number }>('SELECT id FROM fixtures WHERE provider=$1 AND provider_id=$2', [provider, d.fixture.providerId]);
  if (!existingId) {
    const r = await upsertFixtureBasic(provider, d.fixture, competitionId, seasonId);
    existingId = { id: r.fixtureId };
  }

  return tx(async (c) => {
    const f = d.fixture;
    const group = statusGroupOf(f.statusCode);
    const homeId = await upsertTeam(provider, f.home, c);
    const awayId = await upsertTeam(provider, f.away, c);
    const teamIdOf = (pid: string) => (pid === f.home.providerId ? homeId : pid === f.away.providerId ? awayId : null);

    const cur = (await queryOne<FixtureRow>(
      `SELECT id, status_group, status_code, kickoff_at, home_goals, away_goals, elapsed, data_version, snapshot_hash, has_detail
       FROM fixtures WHERE id = $1 FOR UPDATE`,
      [existingId!.id],
      c,
    ))!;

    const normalized = d.events ? normalizeEvents(d.events) : null;
    const previousTimeline = d.source && normalized ? await queryOne<{ source: string | null; version: number }>(
      `SELECT payload->>'source' AS source, version FROM match_snapshots
       WHERE fixture_id=$1 AND jsonb_typeof(payload->'events')='array' ORDER BY version DESC LIMIT 1`, [cur.id], c) : null;
    const timelineChangedSource = !!previousTimeline?.source && previousTimeline.source !== d.source;
    const previousSource = previousTimeline && !timelineChangedSource ? await queryOne<{ version: number }>(
      `SELECT version FROM match_snapshots WHERE fixture_id=$1 AND version < $2
       AND jsonb_typeof(payload->'events')='array' AND payload->>'source' <> $3 ORDER BY version DESC LIMIT 1`,
      [cur.id, previousTimeline.version, d.source], c) : null;
    const hash = snapshotHash(d, normalized?.list ?? null);
    const base: ApplyResult = {
      fixtureId: cur.id,
      changed: false,
      version: cur.data_version,
      firstDetail: !cur.has_detail || timelineChangedSource,
      statusFrom: cur.status_group,
      statusTo: group,
      statusCodeFrom: cur.status_code,
      statusCodeTo: f.statusCode,
      elapsedFrom: cur.elapsed,
      elapsedTo: f.elapsed,
      scoreBefore: [cur.home_goals, cur.away_goals],
      scoreAfter: [f.homeGoals, f.awayGoals],
      kickoffChanged: cur.kickoff_at.getTime() !== new Date(f.kickoffAt).getTime(),
      newEvents: [],
      cancelledEvents: [],
      correctedEvents: [],
      duplicatesCollapsed: normalized?.duplicates ?? 0,
    };

    if (cur.snapshot_hash === hash) {
      // Cùng một bản cập nhật được nhận lại → không tạo thêm gì (BR04)
      await c.query('UPDATE fixtures SET synced_at = now() WHERE id = $1', [cur.id]);
      return base;
    }

    const version = cur.data_version + 1;
    base.changed = true;
    base.version = version;

    await c.query(
      `UPDATE fixtures SET started_at = CASE WHEN $5 IN ('live','finished') THEN COALESCE(started_at, CASE WHEN $5 = 'live' OR status_group = 'live' THEN now() ELSE kickoff_at END) ELSE started_at END,
           finished_at = CASE WHEN $5 = 'finished' THEN COALESCE(finished_at, CASE WHEN status_group = 'live' THEN now() ELSE kickoff_at + interval '115 minutes' END) ELSE finished_at END,
           kickoff_at=$2, round=$3, status_code=$4, status_group=$5, elapsed=$6, elapsed_extra=$7,
         home_goals=$8, away_goals=$9, ht_home=$10, ht_away=$11, ft_home=$12, ft_away=$13,
         venue_name=COALESCE($14, venue_name), venue_city=COALESCE($15, venue_city), referee=COALESCE($16, referee),
         data_version=$17, snapshot_hash=$18, has_detail=has_detail OR $21,
         stats_available = COALESCE($19, stats_available), lineups_available = COALESCE($20, lineups_available),
         detail_format_version = GREATEST(detail_format_version, $22),
         synced_at=now(), changed_at=now()
       WHERE id=$1`,
      [
        cur.id, f.kickoffAt, f.round, f.statusCode, group, f.elapsed, f.elapsedExtra, f.homeGoals, f.awayGoals,
        f.htHome, f.htAway, f.ftHome, f.ftAway, f.venueName, f.venueCity, f.referee, version, hash,
        d.source && d.stats === null ? null : d.stats !== null && d.stats.length > 0,
        d.source && d.lineups === null ? null : d.lineups !== null && d.lineups.length > 0,
        !d.source || d.events !== null || d.lineups !== null || d.players != null,
        d.formatVersion ?? 0,
      ],
    );

    await c.query(`INSERT INTO match_snapshots (fixture_id, version, hash, payload) VALUES ($1,$2,$3,$4)`, [
      cur.id,
      version,
      hash,
      JSON.stringify(d),
    ]);

    if (normalized) {
      await reconcileEvents(c, cur.id, version, normalized.list, teamIdOf, base,
        timelineChangedSource ? cur.data_version : previousSource?.version ?? 0);
    }

    if (d.stats) await saveStats(c, cur.id, homeId, awayId, d.stats, normalized?.list ?? null, f.home.providerId, f.away.providerId);

    if (d.lineups) {
      for (const l of d.lineups) {
        const teamId = teamIdOf(l.teamProviderId);
        if (!teamId) continue;
        if (provider === 'pitchapi') {
          for (const p of [...l.startXI, ...l.substitutes]) {
            if (p.providerId) await upsertPitchPlayer(c, teamId, p.providerId, p);
          }
        }
        await c.query(
          `INSERT INTO fixture_lineups (fixture_id, team_id, formation, coach, start_xi, substitutes)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (fixture_id, team_id) DO UPDATE SET formation=EXCLUDED.formation, coach=EXCLUDED.coach,
             start_xi=EXCLUDED.start_xi, substitutes=EXCLUDED.substitutes`,
          [cur.id, teamId, l.formation, l.coach, JSON.stringify(l.startXI), JSON.stringify(l.substitutes)],
        );
      }
    }

    if (d.players) await savePlayerStats(c, provider, cur.id, d.players, teamIdOf, d.ratingSource ?? ratingSource);

    // P2 (FR19/FR20): tọa độ chỉ lưu khi nguồn thật sự cung cấp; không có thì giữ NULL = "nguồn không hỗ trợ"
    const hasShots = Array.isArray(d.shots);
    const hasHeatmaps = Array.isArray(d.heatmaps);
    const sourceLabel = d.coordinatesSource ?? coordsLabel;
    const hasCoords = sourceLabel !== null && (hasShots || hasHeatmaps);
    if (!d.source || hasCoords) {
      await c.query('UPDATE fixtures SET coords_source = $2 WHERE id = $1', [cur.id, hasCoords ? sourceLabel : null]);
    }
    if (hasCoords) {
      if (hasShots || !d.source) await saveShots(c, cur.id, d.shots ?? [], teamIdOf);
      if (hasHeatmaps || !d.source) await saveHeatmaps(c, cur.id, d.heatmaps ?? [], teamIdOf);
    }
    return base;
  });
}

async function saveShots(c: pg.PoolClient, fixtureId: number, shots: NShot[], teamIdOf: (pid: string) => number | null) {
  await c.query('DELETE FROM match_shots WHERE fixture_id = $1', [fixtureId]);
  const rows = shots
    .map((s) => ({ s, teamId: teamIdOf(s.teamProviderId) }))
    .filter((r) => r.teamId !== null && Number.isFinite(r.s.x) && Number.isFinite(r.s.y));
  if (!rows.length) return;
  await c.query(
    `INSERT INTO match_shots (fixture_id, seq, team_id, player_name, player_key, minute, extra_minute, x, y, outcome, situation)
     SELECT $1, ord, team_id, player_name, player_key, minute, extra_minute, x, y, outcome, situation
     FROM ROWS FROM (jsonb_to_recordset($2::jsonb) AS (team_id bigint, player_name text, player_key text, minute int,
       extra_minute int, x numeric, y numeric, outcome text, situation text))
       WITH ORDINALITY AS r(team_id, player_name, player_key, minute, extra_minute, x, y, outcome, situation, ord)`,
    [
      fixtureId,
      JSON.stringify(
        rows.map(({ s, teamId }) => ({
          team_id: teamId,
          player_name: s.playerName,
          player_key: s.playerName ? playerKeyOf(s.playerProviderId, s.playerName) : null,
          minute: s.minute,
          extra_minute: s.extraMinute,
          x: Math.max(0, Math.min(100, s.x)),
          y: Math.max(0, Math.min(100, s.y)),
          outcome: s.outcome,
          situation: s.situation,
        })),
      ),
    ],
  );
}

async function saveHeatmaps(c: pg.PoolClient, fixtureId: number, maps: NPlayerHeatmap[], teamIdOf: (pid: string) => number | null) {
  await c.query('DELETE FROM player_heatmaps WHERE fixture_id = $1', [fixtureId]);
  for (const m of maps) {
    const teamId = teamIdOf(m.teamProviderId);
    if (!teamId) continue;
    const touches = m.cells.reduce((sum, row) => sum + row.reduce((a, b) => a + b, 0), 0);
    await c.query(
      `INSERT INTO player_heatmaps (fixture_id, team_id, player_key, player_name, cols, rows, cells, touches)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (fixture_id, team_id, player_key) DO UPDATE SET
         player_name = EXCLUDED.player_name, cols = EXCLUDED.cols, rows = EXCLUDED.rows, cells = EXCLUDED.cells, touches = EXCLUDED.touches`,
      [fixtureId, teamId, playerKeyOf(m.playerProviderId, m.playerName), m.playerName, m.cols, m.rows, JSON.stringify(m.cells), touches],
    );
  }
}

export function playerKeyOf(providerId: string | null | undefined, name: string): string {
  return providerId ? `p:${providerId}` : `n:${foldVi(name)}`;
}

async function upsertPitchPlayer(
  c: pg.PoolClient, teamId: number, providerId: string,
  p: { name: string; number: number | null; position: string | null; photoUrl?: string | null },
) {
  return (await queryOne<{ id: number }>(
    `INSERT INTO players (provider, provider_id, team_id, name, search_name, number, position, photo_url)
     VALUES ('pitchapi',$1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (provider, provider_id) DO UPDATE SET
       number = COALESCE(players.number, EXCLUDED.number),
       photo_url = COALESCE(players.photo_url, EXCLUDED.photo_url),
       position = COALESCE(players.position, EXCLUDED.position)
     RETURNING id`,
    [providerId, teamId, p.name, foldVi(p.name), p.number, p.position, p.photoUrl ?? null], c,
  ))?.id ?? null;
}

/** FR09: lưu thống kê cầu thủ; rating NULL giữ nguyên là "chưa có điểm", nguồn điểm được ghi kèm. */
async function savePlayerStats(
  c: pg.PoolClient,
  provider: ProviderName,
  fixtureId: number,
  players: NPlayerMatchStat[],
  teamIdOf: (pid: string) => number | null,
  ratingSource: string,
) {
  for (const p of players) {
    const teamId = teamIdOf(p.teamProviderId);
    if (!teamId) continue;
    let playerId: number | null = null;
    if (p.playerProviderId && provider === 'pitchapi') {
      playerId = await upsertPitchPlayer(c, teamId, p.playerProviderId, p);
    } else if (p.playerProviderId) {
      playerId = (await queryOne<{ id: number }>('SELECT id FROM players WHERE provider=$1 AND provider_id=$2', [provider, p.playerProviderId], c))?.id ?? null;
    }
    if (!playerId) {
      playerId = (await queryOne<{ id: number }>('SELECT id FROM players WHERE team_id=$1 AND search_name=$2 LIMIT 1', [teamId, foldVi(p.name)], c))?.id ?? null;
    }
    await c.query(
      `INSERT INTO player_match_stats (fixture_id, team_id, player_key, player_id, player_name, number, position, substitute, minutes,
         rating, rating_source, goals, assists, shots_total, shots_on, passes_total, passes_key, tackles, saves, yellow_cards, red_cards, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,now())
       ON CONFLICT (fixture_id, team_id, player_key) DO UPDATE SET
         player_id = EXCLUDED.player_id, player_name = EXCLUDED.player_name, number = COALESCE(EXCLUDED.number, player_match_stats.number),
         position = COALESCE(EXCLUDED.position, player_match_stats.position),
         substitute = COALESCE(EXCLUDED.substitute, player_match_stats.substitute), minutes = EXCLUDED.minutes,
         rating = CASE WHEN $22 AND EXCLUDED.rating IS NULL THEN player_match_stats.rating ELSE EXCLUDED.rating END,
         rating_source = CASE WHEN $22 AND EXCLUDED.rating IS NULL THEN player_match_stats.rating_source ELSE EXCLUDED.rating_source END,
         goals = EXCLUDED.goals, assists = EXCLUDED.assists, shots_total = EXCLUDED.shots_total, shots_on = EXCLUDED.shots_on,
         passes_total = EXCLUDED.passes_total, passes_key = EXCLUDED.passes_key, tackles = EXCLUDED.tackles, saves = EXCLUDED.saves,
         yellow_cards = EXCLUDED.yellow_cards, red_cards = EXCLUDED.red_cards, updated_at = now()`,
      [
        fixtureId, teamId, playerKeyOf(p.playerProviderId, p.name), playerId, p.name, p.number, p.position, p.substitute, p.minutes,
        p.rating, p.rating === null ? null : ratingSource, p.goals, p.assists, p.shotsTotal, p.shotsOn, p.passesTotal, p.passesKey,
        p.tackles, p.saves, p.yellow, p.red, provider === 'pitchapi',
      ],
    );
  }
}

async function reconcileEvents(
  c: pg.PoolClient,
  fixtureId: number,
  version: number,
  incoming: IncomingEvent[],
  teamIdOf: (pid: string) => number | null,
  out: ApplyResult,
  keepThroughVersion = 0,
) {
  const existing = await query<EventRow>('SELECT * FROM match_events WHERE fixture_id = $1', [fixtureId], c);
  const byKey = new Map(existing.map((r) => [r.event_key, r]));
  const matchedIds = new Set<number>();
  const unmatchedIncoming: IncomingEvent[] = [];

  // 1) Khớp chính xác theo khóa
  for (const inc of incoming) {
    const row = byKey.get(inc.key);
    if (!row) {
      unmatchedIncoming.push(inc);
      continue;
    }
    matchedIds.add(row.id);
    const upd = await queryOne<EventRow>(
      `UPDATE match_events SET last_seen_version=$2, status='active', comment=$3, assist_name=$4, detail_raw=$5, detail=$6, updated_at=now()
       WHERE id=$1 RETURNING *`,
      [row.id, version, inc.e.comment, inc.e.assistName, inc.e.detailRaw, inc.e.detail],
      c,
    );
    if (row.status === 'cancelled' && upd) out.correctedEvents.push(upd);
  }

  // 2) Nhận ra bản đính chính: cùng danh tính (loại, đội, cầu thủ), phút lệch ≤ 5
  const candidates = existing.filter((r) => !matchedIds.has(r.id) && r.status === 'active');

  const stillNew: IncomingEvent[] = [];
  for (const inc of unmatchedIncoming) {
    const teamId = teamIdOf(inc.e.teamProviderId);
    const cat = inc.identity.split('|')[1];
    const idx = candidates.findIndex(
      (r) =>
        r.type === inc.e.type &&
        rowCategory(r) === cat &&
        r.team_id === teamId &&
        foldVi(r.player_name ?? '') === foldVi(inc.e.playerName ?? '') &&
        (inc.e.type !== 'SUBST' || foldVi(r.assist_name ?? '') === foldVi(inc.e.assistName ?? '')) &&
        Math.abs(r.minute + (r.extra_minute ?? 0) - (inc.e.minute + (inc.e.extraMinute ?? 0))) <= 5,
    );
    if (idx < 0) {
      stillNew.push(inc);
      continue;
    }
    const row = candidates.splice(idx, 1)[0];
    matchedIds.add(row.id);
    const upd = await queryOne<EventRow>(
      `UPDATE match_events SET event_key=$2, minute=$3, extra_minute=$4, detail=$5, detail_raw=$6, comment=$7,
         assist_name=$8, last_seen_version=$9, status='active', updated_at=now()
       WHERE id=$1 RETURNING *`,
      [row.id, inc.key, inc.e.minute, inc.e.extraMinute, inc.e.detail, inc.e.detailRaw, inc.e.comment, inc.e.assistName, version],
      c,
    );
    if (upd) out.correctedEvents.push(upd);
  }

  // 3) Sự kiện mới thực sự
  for (const inc of stillNew) {
    const row = await queryOne<EventRow>(
      `INSERT INTO match_events (fixture_id, event_key, type, detail, detail_raw, comment, minute, extra_minute, team_id,
         player_name, assist_name, first_seen_version, last_seen_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)
       ON CONFLICT (fixture_id, event_key) DO NOTHING RETURNING *`,
      [fixtureId, inc.key, inc.e.type, inc.e.detail, inc.e.detailRaw, inc.e.comment, inc.e.minute, inc.e.extraMinute, teamIdOf(inc.e.teamProviderId), inc.e.playerName, inc.e.assistName, version],
      c,
    );
    if (row) out.newEvents.push(row);
  }

  // 4) Sự kiện không còn trong nguồn → hủy (ví dụ bàn thắng bị VAR từ chối) — giữ lại để minh bạch
  for (const row of candidates.filter((event) => event.last_seen_version > keepThroughVersion)) {
    const upd = await queryOne<EventRow>(
      `UPDATE match_events SET status='cancelled', updated_at=now() WHERE id=$1 RETURNING *`,
      [row.id],
      c,
    );
    if (upd) out.cancelledEvents.push(upd);
  }
}

function rowCategory(r: EventRow): string {
  if (r.type === 'GOAL') return r.detail === 'MISSED_PENALTY' ? 'missed' : 'goal';
  if (r.type === 'SUBST') return 'subst';
  return r.detail;
}

async function saveStats(
  c: pg.PoolClient,
  fixtureId: number,
  homeId: number,
  awayId: number,
  stats: NStat[],
  events: IncomingEvent[] | null,
  homePid: string,
  awayPid: string,
) {
  const countCards = (details: string[], pid: string) =>
    events ? events.filter((x) => x.e.type === 'CARD' && details.includes(x.e.detail) && x.e.teamProviderId === pid).length : null;
  for (const s of stats) {
    let home = s.home;
    let away = s.away;
    // Một số nguồn để trống số thẻ khi bằng 0. Chỉ suy ra khi có diễn biến đầy đủ, nếu không giữ "chưa có dữ liệu".
    if (s.key === 'yellow_cards' || s.key === 'red_cards') {
      const det = s.key === 'yellow_cards' ? ['YELLOW', 'SECOND_YELLOW'] : ['RED', 'SECOND_YELLOW'];
      if (home === null) home = countCards(det, homePid);
      if (away === null) away = countCards(det, awayPid);
    }
    for (const [teamId, value] of [
      [homeId, home],
      [awayId, away],
    ] as [number, number | null][]) {
      await c.query(
        `INSERT INTO team_match_stats (fixture_id, team_id, stat_key, value) VALUES ($1,$2,$3,$4)
         ON CONFLICT (fixture_id, team_id, stat_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [fixtureId, teamId, s.key, value],
      );
    }
  }
}
