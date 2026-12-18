import { query } from '../db/pool.js';

export const seasonInPlay = `f.status_group = 'live' OR
  (f.status_group = 'scheduled' AND f.kickoff_at BETWEEN now() - interval '3 hours' AND now() + interval '5 minutes') OR
  (f.status_group = 'finished' AND f.finished_at > now() - interval '12 minutes')`;

export async function activeSeasons(seasonIds: number[], teamId?: number) {
  const season = seasonIds.length === 1 ? 'f.season_id = $1' : 'f.season_id = ANY($1::bigint[])';
  const rows = await query<{ season_id: number }>(`SELECT DISTINCT f.season_id FROM current_fixtures f
    WHERE ${season} AND (${seasonInPlay})
    ${teamId === undefined ? '' : 'AND (f.home_team_id=$2 OR f.away_team_id=$2)'}`,
  [seasonIds.length === 1 ? seasonIds[0] : seasonIds, ...(teamId === undefined ? [] : [teamId])]);
  return new Set(rows.map((r) => r.season_id));
}

type Row = { team_id: number; name: string; short_name: string | null; logo_url: string | null; group_name: string;
  rank: number; played: number; win: number; draw: number; lose: number; goals_for: number; goals_against: number;
  points: number; form: string | null; updated_at: Date; source_live: boolean };
type Score = { home_team_id: number; away_team_id: number; home_goals: number; away_goals: number;
  status_group: string; kickoff_at: Date; round: string | null; synced_at: Date };

/** Tính bảng tạm trên bản sao. Bảng chính thức vẫn được lưu nguyên trong PostgreSQL. */
export async function standingsView(seasonId: number, type: string, liveUpdates: boolean) {
  const rows = await query<Row>(`SELECT s.*, t.name,t.short_name,t.logo_url FROM standings s JOIN teams t ON t.id=s.team_id
    WHERE s.season_id=$1 ORDER BY s.group_name,s.rank`, [seasonId]);
  const scores = liveUpdates && rows.length ? await query<Score>(`SELECT home_team_id,away_team_id,home_goals,away_goals,status_group,kickoff_at,round,synced_at
    FROM current_fixtures f WHERE season_id=$1 AND home_goals IS NOT NULL AND away_goals IS NOT NULL
      AND ((status_group='live' AND synced_at > now() - interval '5 minutes' AND status_code NOT IN ('ET','BT','P'))
        OR (status_code='FT' AND finished_at > now() - interval '12 minutes'))
    ORDER BY (status_group='live') DESC, kickoff_at DESC`, [seasonId]) : [];
  const byGroup = new Map<string, Row[]>();
  for (const row of rows) {
    if (!byGroup.has(row.group_name)) byGroup.set(row.group_name, []);
    byGroup.get(row.group_name)!.push(row);
  }
  let provisional = false;
  const liveTeams = new Set<number>();
  const usedTeams = new Set<number>();
  for (const score of scores) {
    // Chỉ các trận vòng tính điểm được cộng, kể cả khi cả hai đội trận loại trực tiếp vẫn có trong bảng C1.
    if (type === 'cup' && !/league phase|group stage|vòng bảng/i.test(score.round ?? '')) continue;
    if (usedTeams.has(score.home_team_id) || usedTeams.has(score.away_team_id)) continue;
    for (const group of byGroup.values()) {
      const home = group.find((r) => r.team_id === score.home_team_id);
      const away = group.find((r) => r.team_id === score.away_team_id);
      if (!home || !away) continue;
      const active = score.status_group === 'live';
      if (active) { liveTeams.add(home.team_id); liveTeams.add(away.team_id); }
      const notCounted = (home.source_live && away.source_live) || (active && home.updated_at < score.kickoff_at && away.updated_at < score.kickoff_at);
      if (!notCounted) break;
      addResult(home, score.home_goals, score.away_goals);
      addResult(away, score.away_goals, score.home_goals);
      usedTeams.add(home.team_id);
      usedTeams.add(away.team_id);
      provisional = true;
      break;
    }
  }
  const groups = [...byGroup].map(([name, items]) => {
    const adjusted = items.some((r) => usedTeams.has(r.team_id));
    if (adjusted) items.sort((a, b) => b.points - a.points || (b.goals_for - b.goals_against) - (a.goals_for - a.goals_against) || b.goals_for - a.goals_for || a.rank - b.rank);
    return { name, provisional: adjusted, rows: items.map((r, index) => ({ rank: adjusted ? index + 1 : r.rank,
      team: { id: r.team_id, name: r.name, shortName: r.short_name, logoUrl: r.logo_url },
      played: r.played, win: r.win, draw: r.draw, lose: r.lose, points: r.points,
      goalsFor: r.goals_for, goalsAgainst: r.goals_against, goalDiff: r.goals_for - r.goals_against,
      form: r.form, live: liveTeams.has(r.team_id) })) };
  });
  return { available: rows.length > 0, reason: rows.length ? null : 'no_data', groups, updatedAt: rows[0]?.updated_at ?? null, provisional, liveUpdates };
}

function addResult(row: Row, scored: number, conceded: number) {
  row.played++;
  row.goals_for += scored;
  row.goals_against += conceded;
  if (scored > conceded) { row.win++; row.points += 3; }
  else if (scored < conceded) row.lose++;
  else { row.draw++; row.points++; }
}
