import { query, queryOne } from '../db/pool.js';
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
       JOIN fixtures f ON f.id = ps.fixture_id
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

export async function playerProfile(id: number) {
  const p = await queryOne<any>(
    `SELECT p.*, t.name AS team_name, t.short_name AS team_short, t.logo_url AS team_logo
     FROM players p LEFT JOIN teams t ON t.id = p.team_id WHERE p.id = $1 AND p.provider = $2`,
    [id, currentProvider()],
  );
  if (!p) throw new HttpError(404, 'not_found', 'Không tìm thấy cầu thủ');

  // Thống kê mùa: tổng hợp từ các trận thuộc giải được hỗ trợ đã đồng bộ, theo mùa hiện tại của từng giải
  const season = await query<any>(
    `SELECT c.id AS competition_id, c.name AS competition_name, s.label AS season_label,
       count(*)::int AS appearances,
       count(*) FILTER (WHERE NOT COALESCE(pms.substitute, FALSE))::int AS starts,
       COALESCE(SUM(pms.minutes), 0)::int AS minutes,
       SUM(pms.goals)::int AS goals, SUM(pms.assists)::int AS assists,
       SUM(pms.yellow_cards)::int AS yellow, SUM(pms.red_cards)::int AS red,
       ROUND(AVG(pms.rating), 2)::float AS avg_rating,
       count(pms.rating)::int AS rated_matches,
       max(pms.rating_source) AS rating_source
     FROM player_match_stats pms
     JOIN fixtures f ON f.id = pms.fixture_id
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     JOIN seasons s ON s.id = f.season_id AND s.is_current
     WHERE pms.player_id = $1 AND f.status_group = 'finished'
     GROUP BY c.id, c.name, s.label ORDER BY c.id`,
    [id],
  );

  const matchRows = await query<any>(
    `SELECT pms.*, f.id AS fid FROM player_match_stats pms JOIN fixtures f ON f.id = pms.fixture_id
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     WHERE pms.player_id = $1 AND f.status_group IN ('finished','live')
     ORDER BY f.kickoff_at DESC LIMIT 10`,
    [id],
  );
  const fx = matchRows.length ? await summaries('f.id = ANY($1::bigint[])', [matchRows.map((r) => r.fid)], 'f.kickoff_at DESC', 10) : [];
  const matches = matchRows.map((r) => ({ fixture: fx.find((x) => x.id === r.fid)!, stats: statRow(r) })).filter((m) => m.fixture);

  return {
    player: {
      id: p.id,
      name: p.name,
      position: p.position,
      number: p.number,
      nationality: p.nationality,
      age: p.age,
      photoUrl: p.photo_url ?? playerPhotoUrl(p.provider, p.provider_id),
      team: p.team_id ? { id: p.team_id, name: p.team_name, shortName: p.team_short, logoUrl: p.team_logo } : null,
    },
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
