import { query } from '../db/pool.js';
import { playerIdentity, playerPhotoUrl } from './playerIdentity.js';
import { BSD_LABEL } from '../providers/bsdMapping.js';

interface StandoutRow {
  player_id: number | null;
  player_key: string;
  name: string;
  number: number | null;
  position: string | null;
  provider: string;
  provider_id: string | null;
  photo_url: string | null;
  team_id: number;
  team_name: string;
  apps: number;
  goals: number;
  assists: number;
  avg_rating: number | null;
  rated: number;
  rating_source: string | null;
}

export async function standoutPlayers(scope: { teamId: number } | { seasonId: number }) {
  const teamScope = 'teamId' in scope;
  const leaders = teamScope ? [] : await query<any>(`SELECT l.category,l.rank,l.value,l.matches,p.*,l.team_id,t.name AS team_name
    FROM bsd_season_leaders l JOIN players p ON p.id=l.player_id JOIN teams t ON t.id=l.team_id
    WHERE l.season_id=$1 ORDER BY CASE WHEN l.category='goals' THEN 0 ELSE 1 END,l.rank`, [scope.seasonId]);
  const rows = await query<StandoutRow>(
    `WITH appearances AS (
       SELECT ps.*, f.provider, f.kickoff_at, t.name AS team_name
       FROM player_match_stats ps
       JOIN current_fixtures f ON f.id = ps.fixture_id AND f.status_group = 'finished'
       JOIN seasons s ON s.id = f.season_id
       JOIN competitions c ON c.id = f.competition_id AND c.supported
       JOIN teams t ON t.id = ps.team_id
       WHERE ${teamScope ? 'ps.team_id = $1 AND s.is_current' : 's.id = $1'}
         AND ps.minutes > 0
     ), totals AS (
       SELECT team_id, player_key, COUNT(*)::int AS apps, COALESCE(SUM(goals), 0)::int AS goals,
         COALESCE(SUM(assists), 0)::int AS assists
       FROM appearances GROUP BY team_id, player_key
     ), ratings AS (
       SELECT DISTINCT ON (team_id,player_key) team_id,player_key,rating_source,
         ROUND(AVG(rating), 2)::float AS avg_rating, COUNT(*)::int AS rated
       FROM appearances WHERE rating IS NOT NULL
       GROUP BY team_id,player_key,rating_source ORDER BY team_id,player_key,COUNT(*) DESC,rating_source
     ), latest AS (
       SELECT DISTINCT ON (team_id, player_key) player_id, player_key, player_name, number,
         position, provider, team_id, team_name
       FROM appearances ORDER BY team_id, player_key, kickoff_at DESC, fixture_id DESC
     )
     SELECT COALESCE(p.id, l.player_id) AS player_id, l.player_key, l.player_name AS name,
       COALESCE(l.number, CASE WHEN p.team_id = l.team_id THEN p.number END) AS number,
       COALESCE(l.position, p.position) AS position, l.provider,
       COALESCE(p.provider_id, CASE WHEN l.player_key LIKE 'p:%' THEN substring(l.player_key FROM 3) END) AS provider_id,
       p.photo_url, l.team_id, l.team_name, a.apps, a.goals, a.assists, r.avg_rating, COALESCE(r.rated,0) AS rated, r.rating_source
     FROM totals a JOIN latest l USING (team_id, player_key)
     LEFT JOIN ratings r USING (team_id, player_key)
     LEFT JOIN players p ON p.provider = l.provider AND p.provider_id = CASE
       WHEN l.player_key LIKE 'p:%' THEN substring(l.player_key FROM 3) END
     ORDER BY l.team_id, l.player_key`,
    [teamScope ? scope.teamId : scope.seasonId],
  );
  const best = (key: 'goals' | 'assists' | 'avg_rating', eligible: (row: StandoutRow) => boolean) =>
    rows.filter(eligible).sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0) || b.apps - a.apps)[0];
  const minRated = Math.max(3, Math.floor(Math.max(0, ...rows.map((r) => r.rated)) / 2));
  const scorer = best('goals', (r) => r.goals > 0);
  const assister = best('assists', (r) => r.assists > 0);
  const rated = best('avg_rating', (r) => r.avg_rating !== null && r.rated >= minRated);
  const player = (r: StandoutRow) => ({
    id: r.player_id, name: r.name, number: r.number, position: r.position,
    photoUrl: r.photo_url ?? playerPhotoUrl(r.provider, r.provider_id), teamId: r.team_id, teamName: r.team_name,
  });
  return [
    ...leaders.map((item) => ({ category: `${item.category}-${item.rank}`,
      label: `#${item.rank} ${item.category === 'goals' ? 'Ghi bàn' : 'Kiến tạo'}`, player: playerIdentity(item),
      value: item.value, detail: `${item.value} ${item.category === 'goals' ? 'bàn' : 'kiến tạo'} sau ${item.matches} trận`, source: BSD_LABEL })),
    ...(scorer && !leaders.some((item) => item.category === 'goals') ? [{ category: 'goals', label: 'Ghi bàn nhiều nhất', player: player(scorer), value: scorer.goals, detail: `${scorer.goals} bàn sau ${scorer.apps} trận`, source: null }] : []),
    ...(assister && !leaders.some((item) => item.category === 'assists') ? [{ category: 'assists', label: 'Kiến tạo nhiều nhất', player: player(assister), value: assister.assists, detail: `${assister.assists} kiến tạo sau ${assister.apps} trận`, source: null }] : []),
    ...(rated ? [{ category: 'rating', label: 'Điểm trung bình cao nhất', player: player(rated), value: rated.avg_rating!, detail: `${rated.rated} trận có điểm`, source: rated.rating_source }] : []),
  ];
}
