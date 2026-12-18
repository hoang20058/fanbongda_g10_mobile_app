import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { BsdProvider } from '../providers/bsdProvider.js';
import { getProvider } from '../providers/index.js';
import { ADVANCED_STAT_KEYS, BASIC_STAT_KEYS, StatusGroup } from '../providers/types.js';
import { providerHealth } from '../sync/health.js';
import { foldVi, roundLabel } from '../util/text.js';
import { playerPhotoUrl } from './playerIdentity.js';

export interface TeamRef {
  id: number;
  name: string;
  shortName: string | null;
  logoUrl: string | null;
}

export interface FixtureSummaryDTO {
  id: number;
  competition: { id: number; name: string; country: string | null; logoUrl: string | null; type: string };
  round: string | null;
  kickoffAt: string;
  status: { code: string; group: StatusGroup; elapsed: number | null; extra: number | null };
  home: TeamRef;
  away: TeamRef;
  score: { home: number | null; away: number | null; htHome: number | null; htAway: number | null; ftHome: number | null; ftAway: number | null };
  version: number;
  syncedAt: string | null;
}

export const SUMMARY_SELECT = `
  SELECT f.*, c.name AS c_name, c.logo_url AS c_logo, c.country AS c_country, c.type AS c_type,
         ht.name AS h_name, ht.short_name AS h_short, ht.logo_url AS h_logo,
         at.name AS a_name, at.short_name AS a_short, at.logo_url AS a_logo
  FROM fixtures f
  JOIN competitions c ON c.id = f.competition_id
  JOIN teams ht ON ht.id = f.home_team_id
  JOIN teams at ON at.id = f.away_team_id`;

export function toSummary(r: any): FixtureSummaryDTO {
  return {
    id: r.id,
    competition: { id: r.competition_id, name: r.c_name, country: r.c_country, logoUrl: r.c_logo, type: r.c_type },
    round: roundLabel(r.round),
    kickoffAt: new Date(r.kickoff_at).toISOString(),
    status: { code: r.status_code, group: r.status_group, elapsed: r.elapsed, extra: r.elapsed_extra },
    home: { id: r.home_team_id, name: r.h_name, shortName: r.h_short, logoUrl: r.h_logo },
    away: { id: r.away_team_id, name: r.a_name, shortName: r.a_short, logoUrl: r.a_logo },
    score: { home: r.home_goals, away: r.away_goals, htHome: r.ht_home, htAway: r.ht_away, ftHome: r.ft_home, ftAway: r.ft_away },
    version: r.data_version,
    syncedAt: r.synced_at ? new Date(r.synced_at).toISOString() : null,
  };
}

export function currentProvider() {
  return config.dataMode === 'replay' ? 'replay' : 'pitchapi';
}

export async function summaries(whereSql: string, params: unknown[], orderSql = 'f.kickoff_at ASC, f.id ASC', limit = 500): Promise<FixtureSummaryDTO[]> {
  const rows = await query(`${SUMMARY_SELECT} WHERE f.canonical_fixture_id IS NULL AND (${whereSql}) ORDER BY ${orderSql} LIMIT ${Math.floor(limit)}`, params);
  return rows.map(toSummary);
}

export async function summaryById(id: number): Promise<FixtureSummaryDTO | null> {
  const r = await queryOne(`${SUMMARY_SELECT} WHERE f.id = $1`, [id]);
  return r ? toSummary(r) : null;
}

/** BR02/NFR05: trận đang diễn ra mà lâu chưa đồng bộ được → báo "dữ liệu có thể đã cũ". */
export function staleInfo(group: StatusGroup, syncedAt: Date | null): { stale: boolean; reason: string | null } {
  if (group !== 'live') return { stale: false, reason: null };
  if (providerHealth.isQuotaExhausted()) return { stale: true, reason: 'quota' };
  const limitMs = Math.max(config.pollLiveSeconds * 3000, 90_000);
  if (!syncedAt || Date.now() - syncedAt.getTime() > limitMs) return { stale: true, reason: providerHealth.lastError ? 'source_error' : 'delayed' };
  return { stale: false, reason: null };
}

export interface FixtureDetailDTO {
  provider: string;
  fixture: FixtureSummaryDTO & { venue: { name: string | null; city: string | null }; referee: string | null; season: string | null };
  events: { available: boolean; items: EventDTO[] };
  stats: { available: boolean; items: { key: string; home: number | null; away: number | null }[] };
  lineups: { available: boolean; home: LineupDTO | null; away: LineupDTO | null };
  dataVersion: number;
  syncedAt: string | null;
  changedAt: string | null;
  stale: boolean;
  staleReason: string | null;
}

export interface EventDTO {
  id: number;
  type: string;
  detail: string;
  detailRaw: string | null;
  comment: string | null;
  minute: number;
  extraMinute: number | null;
  side: 'home' | 'away' | null;
  teamId: number | null;
  playerName: string | null;
  assistName: string | null;
  status: 'active' | 'cancelled';
}

interface LineupPlayerDTO {
  name: string;
  number: number | null;
  position: string | null;
  playerId: number | null;
  playerKey: string;
  grid: string | null;
  photoUrl: string | null;
}

interface LineupDTO {
  formation: string | null;
  coach: string | null;
  startXI: LineupPlayerDTO[];
  substitutes: LineupPlayerDTO[];
}

export async function fixtureDetail(id: number): Promise<FixtureDetailDTO | null> {
  const r = await queryOne(
    `${SUMMARY_SELECT.replace('SELECT f.*,', 'SELECT f.*, s.label AS season_label,')}
     LEFT JOIN seasons s ON s.id = f.season_id WHERE f.id = $1`,
    [id],
  );
  if (!r) return null;
  const summary = toSummary(r);
  const events = await query<any>(
    `SELECT * FROM match_events WHERE fixture_id = $1 ORDER BY minute, COALESCE(extra_minute, 0), id`,
    [id],
  );
  const statRows = await query<{ team_id: number; stat_key: string; value: number | null }>(
    'SELECT team_id, stat_key, value FROM team_match_stats WHERE fixture_id = $1',
    [id],
  );
  const lineupRows = await query<any>('SELECT * FROM fixture_lineups WHERE fixture_id = $1', [id]);

  // Chỉ số cơ bản luôn có hàng (thiếu → null = "Chưa có dữ liệu"); chỉ số nâng cao chỉ hiện khi nguồn có
  const statsAvailable = statRows.length > 0;
  const statItems: FixtureDetailDTO['stats']['items'] = [];
  if (statsAvailable) {
    const get = (teamId: number, key: string) => {
      const row = statRows.find((s) => s.team_id === teamId && s.stat_key === key);
      return row ? row.value : undefined;
    };
    for (const key of BASIC_STAT_KEYS) {
      statItems.push({ key, home: get(r.home_team_id, key) ?? null, away: get(r.away_team_id, key) ?? null });
    }
    for (const key of ADVANCED_STAT_KEYS) {
      const h = get(r.home_team_id, key);
      const a = get(r.away_team_id, key);
      if (h !== undefined || a !== undefined) statItems.push({ key, home: h ?? null, away: a ?? null });
    }
  }

  // Liên kết cầu thủ trong đội hình với trang cầu thủ (FR09) qua mã nhà cung cấp
  const providerIds = lineupRows.flatMap((l) => [...(l.start_xi ?? []), ...(l.substitutes ?? [])].map((p: any) => p.providerId).filter(Boolean));
  const idRows = providerIds.length
    ? await query<{ id: number; provider_id: string; position: string | null; photo_url: string | null }>('SELECT id, provider_id, position, photo_url FROM players WHERE provider = $1 AND provider_id = ANY($2::text[])', [r.provider, providerIds])
    : [];
  const profiles = new Map(idRows.map((x) => [x.provider_id, x]));
  const mapPlayer = (p: any): LineupPlayerDTO => ({
    name: p.name,
    number: p.number ?? null,
    position: p.position ?? profiles.get(p.providerId)?.position ?? null,
    playerId: profiles.get(p.providerId)?.id ?? null,
    playerKey: p.providerId ? `p:${p.providerId}` : `n:${foldVi(p.name)}`,
    grid: p.grid ?? null,
    photoUrl: profiles.get(p.providerId)?.photo_url ?? p.photoUrl ?? playerPhotoUrl(r.provider, p.providerId),
  });
  const lineupFor = (teamId: number): LineupDTO | null => {
    const l = lineupRows.find((x) => x.team_id === teamId);
    return l ? { formation: l.formation, coach: l.coach, startXI: (l.start_xi ?? []).map(mapPlayer), substitutes: (l.substitutes ?? []).map(mapPlayer) } : null;
  };

  const st = staleInfo(r.status_group, r.synced_at ? new Date(r.synced_at) : null);
  return {
    provider: r.provider,
    fixture: {
      ...summary,
      venue: { name: r.venue_name, city: r.venue_city },
      referee: r.referee,
      season: r.season_label ?? null,
    },
    events: {
      available: r.has_detail,
      items: events.map((e) => ({
        id: e.id,
        type: e.type,
        detail: e.detail,
        detailRaw: e.detail_raw,
        comment: e.comment,
        minute: e.minute,
        extraMinute: e.extra_minute,
        side: e.team_id === r.home_team_id ? 'home' : e.team_id === r.away_team_id ? 'away' : null,
        teamId: e.team_id,
        playerName: e.player_name,
        assistName: e.assist_name,
        status: e.status,
      })),
    },
    stats: { available: statsAvailable, items: statItems },
    lineups: {
      available: lineupRows.length > 0,
      home: lineupFor(r.home_team_id),
      away: lineupFor(r.away_team_id),
    },
    dataVersion: r.data_version,
    syncedAt: r.synced_at ? new Date(r.synced_at).toISOString() : null,
    changedAt: r.changed_at ? new Date(r.changed_at).toISOString() : null,
    stale: st.stale,
    staleReason: st.reason,
  };
}

/** FR07 — đối đầu và phong độ. Mọi tỉ lệ đều kèm phạm vi tính rõ ràng. */
export async function headToHead(id: number, asOf?: Date, loadFromSource = false) {
  const row = await queryOne(`${SUMMARY_SELECT} WHERE f.id = $1`, [id]);
  if (!row) return null;
  const f = toSummary(row);
  const kickoff = new Date(f.kickoffAt);
  const cutoff = asOf && asOf < kickoff ? asOf : kickoff;
  const finished = `f.status_group = 'finished' AND f.home_goals IS NOT NULL AND f.away_goals IS NOT NULL`;
  const meetings = await summaries(
    `${finished} AND f.provider = $1 AND f.kickoff_at < $2 AND f.id <> $3 AND
     ((f.home_team_id = $4 AND f.away_team_id = $5) OR (f.home_team_id = $5 AND f.away_team_id = $4))`,
    [row.provider, cutoff, id, f.home.id, f.away.id],
    'f.kickoff_at DESC, f.id DESC',
    10,
  );
  const provider = getProvider();
  const upstream = loadFromSource && !asOf && row.provider === 'pitchapi' && provider instanceof BsdProvider
    ? await provider.getMeetings(row.provider_id, cutoff) : null;
  const sourceIds = upstream?.matches.flatMap((m) => m.sourceId ? [m.sourceId] : []) ?? [];
  const linked = sourceIds.length ? await query<{ source_fixture_id: string; fixture_id: number }>(
    `SELECT source_fixture_id, fixture_id FROM fixture_provider_links WHERE source='bsd' AND source_fixture_id=ANY($1::text[])`, [sourceIds]) : [];
  const history = meetings.map((m) => ({ key: `local:${m.id}`, fixtureId: m.id as number | null, kickoffAt: m.kickoffAt,
    home: m.home, away: m.away, homeGoals: m.score.home!, awayGoals: m.score.away!, competitionName: m.competition.name as string | null }));
  const sources = new Set<string>();
  for (const m of upstream?.matches ?? []) {
    const date = new Date(m.kickoffAt).toISOString();
    const key = m.sourceId ? `bsd:${m.sourceId}` : `${date}:${m.homeIsCurrentHome}:${m.homeGoals}:${m.awayGoals}`;
    if (sources.has(key)) continue;
    sources.add(key);
    const home = m.homeIsCurrentHome ? f.home : f.away;
    const away = m.homeIsCurrentHome ? f.away : f.home;
    const linkedId = linked.find((l) => l.source_fixture_id === m.sourceId)?.fixture_id;
    const candidates = history.map((saved, index) => ({ saved, index })).filter(({ saved }) => saved.key.startsWith('local:') &&
      (linkedId ? saved.fixtureId === linkedId : saved.kickoffAt.slice(0, 10) === date.slice(0, 10) && saved.home.id === home.id && saved.away.id === away.id));
    const same = candidates.length === 1 ? candidates[0].index : -1;
    const entry = { key, fixtureId: same >= 0 ? history[same].fixtureId : linkedId ?? null, kickoffAt: date, home, away,
      homeGoals: m.homeGoals, awayGoals: m.awayGoals, competitionName: same >= 0 ? history[same].competitionName : null };
    if (same >= 0) history[same] = entry;
    else history.push(entry);
  }
  const results = history.sort((a, b) => b.kickoffAt.localeCompare(a.kickoffAt)).slice(0, loadFromSource ? 10 : 5);
  let homeWins = 0;
  let draws = 0;
  let awayWins = 0;
  for (const m of results) {
    const homeSideGoals = m.home.id === f.home.id ? m.homeGoals : m.awayGoals;
    const awaySideGoals = m.home.id === f.home.id ? m.awayGoals : m.homeGoals;
    if (homeSideGoals > awaySideGoals) homeWins++;
    else if (homeSideGoals === awaySideGoals) draws++;
    else awayWins++;
  }

  const formOf = async (teamId: number) => {
    const list = await summaries(
      `${finished} AND f.provider = $1 AND f.kickoff_at < $2 AND f.id <> $3 AND (f.home_team_id = $4 OR f.away_team_id = $4)`,
      [row.provider, cutoff, id, teamId],
      'f.kickoff_at DESC',
      5,
    );
    const results = list.map((m) => {
      const gf = m.home.id === teamId ? m.score.home! : m.score.away!;
      const ga = m.home.id === teamId ? m.score.away! : m.score.home!;
      return { fixture: m, result: gf > ga ? 'W' : gf === ga ? 'D' : 'L' };
    });
    const wins = results.filter((x) => x.result === 'W').length;
    return {
      teamId,
      matches: results,
      sampleSize: results.length,
      wins,
      draws: results.filter((x) => x.result === 'D').length,
      losses: results.filter((x) => x.result === 'L').length,
      // Không phải xác suất thắng trận tiếp theo — chỉ là tỉ lệ trong phạm vi nêu ở scope
      winRate: results.length ? Math.round((wins / results.length) * 100) : null,
      scope: `${results.length} trận đã kết thúc gần nhất`,
    };
  };

  return {
    headToHead: {
      matches: meetings.slice(0, 5),
      meetings: results,
      source: upstream?.matches.length ? upstream.source : null,
      sampleSize: results.length,
      homeWins,
      draws,
      awayWins,
      scope: `${results.length} lần gặp nhau gần nhất (đã kết thúc)`,
    },
    form: { home: await formOf(f.home.id), away: await formOf(f.away.id) },
  };
}
