import { query, queryOne } from '../db/pool.js';
import { ADVANCED_STAT_KEYS, BASIC_STAT_KEYS } from '../providers/types.js';

export type AnalysisKind = 'halftime' | 'fulltime' | 'checkpoint';

/** Dữ liệu đầu vào xác định cho một bản phân tích — gắn với phiên bản dữ liệu trận (FR11, BR06). */
export interface AnalysisInput {
  fixtureId: number;
  dataVersion: number;
  dataUpdatedAt: string | null;
  kind: AnalysisKind;
  checkpoint: number;
  provider: string;
  competition: string;
  status: { code: string; group: string; elapsed: number | null; extra: number | null };
  home: string;
  away: string;
  score: { home: number | null; away: number | null; htHome: number | null; htAway: number | null; ftHome: number | null; ftAway: number | null };
  stats: { key: string; home: number | null; away: number | null }[];
  statsAvailable: boolean;
  goals: { minute: number; extra: number | null; side: 'home' | 'away'; player: string | null; detail: string }[];
  redCards: { minute: number; extra: number | null; side: 'home' | 'away'; player: string | null }[];
}

export async function buildAnalysisInput(fixtureId: number, kind: AnalysisKind, checkpoint = 0): Promise<AnalysisInput | null> {
  const f = await queryOne<any>(
    `SELECT f.*, c.name AS c_name, ht.name AS h_name, at.name AS a_name
     FROM fixtures f JOIN competitions c ON c.id = f.competition_id
     JOIN teams ht ON ht.id = f.home_team_id JOIN teams at ON at.id = f.away_team_id WHERE f.id = $1`,
    [fixtureId],
  );
  if (!f) return null;
  const events = await query<any>(
    `SELECT * FROM match_events WHERE fixture_id = $1 AND status = 'active' ORDER BY minute, COALESCE(extra_minute,0), id`,
    [fixtureId],
  );
  const statRows = await query<any>('SELECT team_id, stat_key, value FROM team_match_stats WHERE fixture_id = $1', [fixtureId]);
  const side = (teamId: number | null): 'home' | 'away' => (teamId === f.away_team_id ? 'away' : 'home');
  const get = (teamId: number, key: string) => statRows.find((s) => s.team_id === teamId && s.stat_key === key);
  const stats: AnalysisInput['stats'] = [];
  for (const key of [...BASIC_STAT_KEYS, ...ADVANCED_STAT_KEYS]) {
    const h = get(f.home_team_id, key);
    const a = get(f.away_team_id, key);
    if (h === undefined && a === undefined) continue;
    stats.push({ key, home: h?.value ?? null, away: a?.value ?? null });
  }
  return {
    fixtureId,
    dataVersion: f.data_version,
    dataUpdatedAt: f.changed_at ? new Date(f.changed_at).toISOString() : null,
    kind,
    checkpoint,
    provider: f.provider,
    competition: f.c_name,
    status: { code: f.status_code, group: f.status_group, elapsed: f.elapsed, extra: f.elapsed_extra },
    home: f.h_name,
    away: f.a_name,
    score: { home: f.home_goals, away: f.away_goals, htHome: f.ht_home, htAway: f.ht_away, ftHome: f.ft_home, ftAway: f.ft_away },
    stats,
    statsAvailable: statRows.length > 0,
    goals: events
      .filter((e) => e.type === 'GOAL' && e.detail !== 'MISSED_PENALTY')
      .map((e) => ({ minute: e.minute, extra: e.extra_minute, side: side(e.team_id), player: e.player_name, detail: e.detail })),
    redCards: events
      .filter((e) => e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW'))
      .map((e) => ({ minute: e.minute, extra: e.extra_minute, side: side(e.team_id), player: e.player_name })),
  };
}
