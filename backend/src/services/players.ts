import { cache } from '../cache.js';
import { query, queryOne } from '../db/pool.js';
import { BsdProvider } from '../providers/bsdProvider.js';
import { getProvider } from '../providers/index.js';
import { HttpError } from '../util/log.js';
import { currentProvider, summaries } from './fixtures.js';
import { playerPhotoUrl } from './playerIdentity.js';

/**
 * FR09 — hồ sơ cầu thủ: thông tin cơ bản và thống kê theo trận/mùa.
 * Điểm đánh giá lấy từ nhà cung cấp, ghi rõ nguồn; không tự tạo điểm khi nguồn không có
 * (trung bình chỉ tính trên các trận có điểm và nêu số trận đó).
 */

function statRow(r: any) {
  return {
    playerId: r.player_id,
    playerKey: r.player_key,
    name: r.player_name,
    number: r.number,
    position: r.position,
    substitute: r.substitute,
    minutes: r.minutes,
    rating: r.rating,
    ratingSource: r.rating_source,
    goals: r.goals,
    assists: r.assists,
    shotsTotal: r.shots_total,
    shotsOn: r.shots_on,
    passesTotal: r.passes_total,
    passesKey: r.passes_key,
    tackles: r.tackles,
    saves: r.saves,
    yellow: r.yellow_cards,
    red: r.red_cards,
  };
}

export async function fixturePlayerStats(fixtureId: number) {
  const f = await queryOne<{ home_team_id: number; away_team_id: number; status_group: string }>(
    'SELECT home_team_id, away_team_id, status_group FROM fixtures WHERE id = $1', [fixtureId],
  );
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  const rows = await query<any>(
    `SELECT * FROM player_match_stats WHERE fixture_id = $1 ORDER BY substitute NULLS FIRST, number NULLS LAST, player_name`,
    [fixtureId],
  );
  const sources = [...new Set(rows.map((r) => r.rating_source).filter(Boolean))];
  const previous = f.status_group === 'scheduled' ? await previousLineupRatings(fixtureId) : [];
  return {
    available: rows.length > 0,
    ratingsAvailable: rows.some((r) => r.rating !== null),
    ratingSource: sources[0] ?? null,
    home: rows.filter((r) => r.team_id === f.home_team_id).map(statRow),
    away: rows.filter((r) => r.team_id === f.away_team_id).map(statRow),
    previousHome: previous.filter((r) => r.teamId === f.home_team_id),
    previousAway: previous.filter((r) => r.teamId === f.away_team_id),
  };
}

interface PreviousRating {
  teamId: number;
  playerKey: string;
  rating: number | null;
  ratingSource: string | null;
  kickoffAt: Date;
}

/** Trận đã kết thúc gần nhất mà cầu thủ có mặt trong dữ liệu đã đồng bộ. */
async function previousLineupRatings(fixtureId: number): Promise<PreviousRating[]> {
  return query<PreviousRating>(
    `WITH lineup_players AS (
       SELECT DISTINCT l.team_id, p->>'providerId' AS provider_player_id
       FROM fixture_lineups l
       CROSS JOIN LATERAL jsonb_array_elements(l.start_xi || l.substitutes) p
       WHERE l.fixture_id = $1 AND NULLIF(p->>'providerId', '') IS NOT NULL
     )
     SELECT lp.team_id AS "teamId", 'p:' || lp.provider_player_id AS "playerKey",
            latest.rating, latest.rating_source AS "ratingSource", latest.kickoff_at AS "kickoffAt"
     FROM fixtures current_match
     CROSS JOIN lineup_players lp
     CROSS JOIN LATERAL (
       SELECT ps.rating, ps.rating_source, f.kickoff_at
       FROM player_match_stats ps
       JOIN current_fixtures f ON f.id = ps.fixture_id
       WHERE ps.player_key = 'p:' || lp.provider_player_id AND ps.minutes > 0
         AND f.provider = current_match.provider AND f.status_group = 'finished'
         AND f.kickoff_at < current_match.kickoff_at AND f.kickoff_at <= now()
       ORDER BY f.kickoff_at DESC, f.id DESC
       LIMIT 1
     ) latest
     WHERE current_match.id = $1 AND current_match.status_group = 'scheduled'`,
    [fixtureId],
  );
}

async function playerRecord(id: number) {
  const p = await queryOne<any>(
    `SELECT p.*, t.name AS team_name, t.short_name AS team_short, t.logo_url AS team_logo
     FROM players p LEFT JOIN teams t ON t.id = p.team_id WHERE p.id = $1 AND p.provider = $2`,
    [id, currentProvider()],
  );
  if (!p) throw new HttpError(404, 'not_found', 'Không tìm thấy cầu thủ');
  return p;
}

function playerInfo(p: Awaited<ReturnType<typeof playerRecord>>) {
  return {
    id: p.id as number,
    name: p.name as string,
    position: p.position as string | null,
    number: p.number as number | null,
    nationality: p.nationality as string | null,
    age: p.age as number | null,
    photoUrl: p.photo_url ?? playerPhotoUrl(p.provider, p.provider_id),
    team: p.team_id ? { id: p.team_id, name: p.team_name, shortName: p.team_short, logoUrl: p.team_logo } : null,
  };
}

export async function playerProfile(id: number) {
  const p = await playerRecord(id);

  // Thống kê mùa: tổng hợp từ các trận thuộc giải được hỗ trợ đã đồng bộ, theo mùa hiện tại của từng giải
  const season = await query<any>(
    `SELECT c.id AS competition_id, c.name AS competition_name, s.label AS season_label,
       count(*)::int AS appearances,
       count(*) FILTER (WHERE NOT COALESCE(pms.substitute, FALSE))::int AS starts,
       COALESCE(SUM(pms.minutes), 0)::int AS minutes,
       SUM(pms.goals)::int AS goals, SUM(pms.assists)::int AS assists,
       SUM(pms.yellow_cards)::int AS yellow, SUM(pms.red_cards)::int AS red,
       CASE WHEN COUNT(DISTINCT pms.rating_source) = 1 THEN ROUND(AVG(pms.rating), 2)::float END AS avg_rating,
       CASE WHEN COUNT(DISTINCT pms.rating_source) = 1 THEN count(pms.rating)::int ELSE 0 END AS rated_matches,
       CASE WHEN COUNT(DISTINCT pms.rating_source) = 1 THEN max(pms.rating_source) END AS rating_source
     FROM player_match_stats pms
     JOIN current_fixtures f ON f.id = pms.fixture_id
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     JOIN seasons s ON s.id = f.season_id AND s.is_current
     WHERE pms.player_id = $1 AND f.status_group = 'finished'
     GROUP BY c.id, c.name, s.label ORDER BY c.id`,
    [id],
  );

  const matchRows = await query<any>(
    `SELECT pms.*, f.id AS fid FROM player_match_stats pms JOIN current_fixtures f ON f.id = pms.fixture_id
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     WHERE pms.player_id = $1 AND f.status_group IN ('finished','live')
     ORDER BY f.kickoff_at DESC LIMIT 10`,
    [id],
  );
  const fx = matchRows.length ? await summaries('f.id = ANY($1::bigint[])', [matchRows.map((r) => r.fid)], 'f.kickoff_at DESC', 10) : [];
  const matches = matchRows.map((r) => ({ fixture: fx.find((x) => x.id === r.fid)!, stats: statRow(r) })).filter((m) => m.fixture);

  return {
    player: playerInfo(p),
    season: season.map((s) => ({
      competitionId: s.competition_id,
      competitionName: s.competition_name,
      season: s.season_label,
      appearances: s.appearances,
      starts: s.starts,
      minutes: s.minutes,
      goals: s.goals,
      assists: s.assists,
      yellow: s.yellow,
      red: s.red,
      avgRating: s.avg_rating,
      ratedMatches: s.rated_matches,
      ratingSource: s.rating_source,
    })),
    seasonScope: 'Tổng hợp từ các trận đã kết thúc thuộc giải được hỗ trợ mà hệ thống đã đồng bộ',
    matches,
  };
}

type Dossier = Awaited<ReturnType<BsdProvider['getPlayerDossier']>>;
const pendingDossiers = new Map<string, Promise<Dossier>>();

export async function playerDossier(id: number) {
  const p = await playerRecord(id);
  const provider = getProvider();
  let details: Dossier | null = null;
  if (p.provider === 'pitchapi' && provider instanceof BsdProvider) {
    const key = `player:dossier:${p.provider_id}`;
    details = await cache.getJson<Dossier>(key);
    if (!details) {
      let pending = pendingDossiers.get(key);
      if (!pending) {
        pending = provider.getPlayerDossier(p.provider_id).then(async (data) => {
          await cache.setJson(key, data, data.complete ? 900 : 120);
          return data;
        }).finally(() => pendingDossiers.delete(key));
        pendingDossiers.set(key, pending);
      }
      details = await pending;
    }
  }
  const player = playerInfo(p);
  const sourceProfile = details?.bio ?? details?.pitch;
  return { player: { ...player, photoUrl: player.photoUrl ?? sourceProfile?.photoUrl,
    position: sourceProfile?.position ?? player.position, nationality: sourceProfile?.nationality ?? player.nationality,
    number: sourceProfile?.number ?? player.number },
    source: details?.source ?? null, bio: details?.bio ?? null, career: details?.career ?? [],
    transfers: details?.transfers ?? [], values: details?.values ?? [], currentValueEur: details?.currentValueEur ?? null,
    nationalRecord: details?.nationalRecord ?? null };
}

export async function playerMatchHistory(id: number, offset: number, source?: 'bsd' | 'local') {
  const p = await playerRecord(id);
  const provider = getProvider();
  const key = `player:matches:${p.provider}:${p.provider_id}:${source ?? 'auto'}:${offset}`;
  const saved = await cache.getJson(key);
  if (saved) return saved;
  if (source !== 'local' && p.provider === 'pitchapi' && provider instanceof BsdProvider) {
    const log = await provider.getPlayerMatchLog(p.provider_id, offset);
    if (log && (log.rows.length || log.nextOffset !== null || offset > 0)) {
      const links = log.rows.length ? await query<{ source_fixture_id: string; fixture_id: number }>(
        `SELECT source_fixture_id, fixture_id FROM fixture_provider_links WHERE source='bsd' AND source_fixture_id=ANY($1::text[])`,
        [log.rows.map((m) => m.eventId)]) : [];
      const fixtures = links.length ? await summaries('f.id=ANY($1::bigint[])', [links.map((l) => l.fixture_id)], 'f.kickoff_at DESC', links.length) : [];
      const items = await Promise.all(log.rows.map(async (m) => {
        const local = fixtures.find((f) => f.id === links.find((l) => l.source_fixture_id === m.eventId)?.fixture_id);
        const match = local ? { kickoffAt: local.kickoffAt, home: local.home, away: local.away,
          homeGoals: local.score.home, awayGoals: local.score.away } : await provider.getPlayerMatchEvent(m.eventId);
        return { ...m, id: `bsd:${m.eventId}`, kickoffAt: match?.kickoffAt ?? null, home: match?.home ?? null,
          away: match?.away ?? null, homeGoals: match?.homeGoals ?? null, awayGoals: match?.awayGoals ?? null,
          fixtureId: local?.id ?? null, competition: local?.competition.name ?? null };
      }));
      const response = { items, nextOffset: log.nextOffset, source: 'bsd' };
      if (items.every((m) => m.kickoffAt)) await cache.setJson(key, response, 300);
      return response;
    }
  }
  if (source === 'bsd') {
    throw new HttpError(503, 'source_unavailable', 'Chưa tải được trang lịch sử từ BSD. Vui lòng thử lại.');
  }
  const rows = await query<any>(`SELECT ps.*, f.id AS fid FROM player_match_stats ps JOIN current_fixtures f ON f.id=ps.fixture_id
    WHERE ps.player_id=$1 AND ps.minutes>0 AND f.status_group='finished' ORDER BY f.kickoff_at DESC, f.id DESC LIMIT 9 OFFSET $2`, [id, offset]);
  const fixtures = rows.length ? await summaries('f.id=ANY($1::bigint[])', [rows.map((r) => r.fid)], 'f.kickoff_at DESC', 9) : [];
  const items = rows.slice(0, 8).flatMap((r) => {
    const f = fixtures.find((m) => m.id === r.fid);
    if (!f) return [];
    return [{ id: `local:${f.id}`, kickoffAt: f.kickoffAt, home: f.home, away: f.away, homeGoals: f.score.home,
      awayGoals: f.score.away, fixtureId: f.id, competition: f.competition.name, minutes: r.minutes, rating: r.rating,
      goals: r.goals, assists: r.assists, yellow: r.yellow_cards, red: r.red_cards }];
  });
  return { items, nextOffset: rows.length > 8 ? offset + 8 : null, source: 'local' };
}
