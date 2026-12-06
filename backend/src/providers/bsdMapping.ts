import { emptyPlayerStats, eventKind, keyOf, modernStats, modernTeam, numeric, string } from './modernMapping.js';
import type { NEvent, NFixture, NLineup, NLineupPlayer, NPlayerHeatmap, NPlayerMatchStat, NShot } from './types.js';

export const BSD_ORIGIN = 'https://sports.bzzoiro.com';
export const BSD_LABEL = 'Bzzoiro Sports Data';
export type BsdId = string;

export interface BsdMatch {
  id: number;
  league_id?: number;
  season_id?: number;
  home_team_id: number;
  away_team_id: number;
  home_team: string;
  away_team: string;
  event_date: string;
  status: string;
  period?: string;
  current_minute?: number;
  home_score?: number;
  away_score?: number;
  home_score_ht?: number;
  away_score_ht?: number;
  extra_time_score?: { home?: number; away?: number } | null;
  penalty_shootout?: object | null;
  round_label?: string;
  round_name?: string;
  round_number?: number;
  home_coach?: { name?: string };
  away_coach?: { name?: string };
  replaced_by?: number | null;
}

export interface BsdPlayer { id: number | null; name: string; position?: string; jersey_number?: number; nationality?: string }
interface BsdSide { team_id: number; formation: string; players: BsdPlayer[]; substitutes: BsdPlayer[] }
export interface BsdLineups {
  event_id: number;
  lineup_status: string;
  lineups: { home: BsdSide; away: BsdSide } | null;
  unavailable_players: { home: BsdAbsence[]; away: BsdAbsence[] } | null;
}
interface BsdAbsence extends BsdPlayer { reason?: string; status?: string }
interface BsdIncident {
  id?: number | string;
  type: string;
  minute?: number;
  added_time?: number;
  extra_time?: number;
  is_home?: boolean;
  team_id?: number;
  player?: string;
  player_id?: number;
  assist?: string;
  player_in?: string;
  player_in_id?: number;
  player_out?: string;
  incident_class?: string;
  goal_type?: string;
  card_type?: string;
  decision?: string;
  reason?: string;
  rescinded?: boolean;
}
export type BsdBox = { stats?: { home: Record<string, unknown>; away: Record<string, unknown> }; shotmap?: BsdShot[] };
interface BsdShot { min: number; added?: number; home: boolean; type: string; sit: string; pos: { x: number; y: number }; player_id?: number }
export type BsdPlayerStat = { player_id: number; team_id: number; [key: string]: unknown };
export type BsdHeatmap = { player_id: number; team_id: number; points: { x: number; y: number }[] };

export const bsdId = (id: unknown): BsdId | null => typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
export const bsdImage = (kind: 'team' | 'player' | 'league', id: string) => `${BSD_ORIGIN}/img/${kind}/${id}/`;
export const bsdTeam = (id: string, name: string, providerId = `bsd:${id}`) => modernTeam({ id: providerId, name, image_url: bsdImage('team', id) });

const statuses: Record<string, string> = {
  notstarted: 'NS', upcoming: 'NS', delayed: 'NS', postponed: 'PST', cancelled: 'CANC', canceled: 'CANC',
  unresolved: 'TBD', abandoned: 'ABD', interrupted: 'INT', suspended: 'SUSP', inprogress: 'LIVE', live: 'LIVE',
  '1sthalf': '1H', '2ndhalf': '2H', halftime: 'HT', extratime: 'ET', extratimehalftime: 'BT',
  penalties: 'P', finished: 'FT', aet: 'AET', ap: 'PEN', afterpenalties: 'PEN', awarded: 'AWD', walkover: 'WO',
};

export function bsdMatchState(row: BsdMatch) {
  const raw = statuses[keyOf(row.status ?? '')];
  const period = statuses[keyOf(row.period ?? '')];
  const active = raw === 'LIVE' || raw === 'P' || raw === '1H' || raw === '2H' || raw === 'ET' || raw === 'HT';
  const statusCode = raw === 'FT' ? row.penalty_shootout ? 'PEN' : row.extra_time_score ? 'AET' : 'FT' :
    active && raw !== 'P' ? period ?? raw : raw;
  if (!statusCode) return null;
  const home = numeric(row.home_score), away = numeric(row.away_score);
  const minute = numeric(row.current_minute);
  const offset = statusCode === '2H' ? 45 : statusCode === 'ET' ? 90 : 0;
  const finished = ['FT', 'PEN', 'AET', 'AWD'].includes(statusCode);
  return { statusCode, elapsed: active && minute !== null ? minute + offset : null, elapsedExtra: null,
    homeGoals: home === null ? null : home + (numeric(row.extra_time_score?.home) ?? 0),
    awayGoals: away === null ? null : away + (numeric(row.extra_time_score?.away) ?? 0),
    htHome: numeric(row.home_score_ht), htAway: numeric(row.away_score_ht),
    ftHome: finished ? home : null, ftAway: finished ? away : null };
}

export function bsdLineupPlayer(p: BsdPlayer, identity: Map<string, string>): NLineupPlayer {
  const id = bsdId(p.id);
  return { providerId: id ? identity.get(id) ?? null : null, name: p.name, position: string(p.position),
    number: numeric(p.jersey_number), photoUrl: id ? bsdImage('player', id) : null };
}

export function bsdLineups(doc: BsdLineups | null, row: BsdMatch, fixture: NFixture, identity: Map<string, string>): NLineup[] | null {
  if (doc?.lineup_status !== 'confirmed' || !doc.lineups) return null;
  const sides = (['home', 'away'] as const).flatMap((side) => {
    const item = doc.lineups?.[side];
    const teamId = side === 'home' ? row.home_team_id : row.away_team_id;
    if (item?.team_id !== teamId || !item.players?.length) return [];
    return [{ teamProviderId: fixture[side].providerId, formation: string(item.formation),
      coach: string(side === 'home' ? row.home_coach?.name : row.away_coach?.name),
      startXI: item.players.filter((p) => string(p.name)).map((p) => bsdLineupPlayer(p, identity)),
      substitutes: (item.substitutes ?? []).filter((p) => string(p.name)).map((p) => bsdLineupPlayer(p, identity)) }];
  });
  return sides.length ? sides : null;
}

export function bsdEvents(rows: BsdIncident[] | undefined, fixture: NFixture, row: BsdMatch, identities: Map<string, string>): NEvent[] | null {
  if (!rows?.length) return null;
  const events = rows.flatMap((e): NEvent[] => {
    if (e.rescinded) return [];
    const type = keyOf(e.type ?? '');
    const classification = keyOf(e.incident_class ?? e.card_type ?? e.goal_type ?? e.decision ?? '');
    const card = /^(yellow|yellowcard)$/.test(classification) ? 'yellowcard' : /^(red|redcard)$/.test(classification) ? 'redcard' :
      /secondyellow|yellowred/.test(classification) ? 'secondyellow' : '';
    const kind = type === 'vardecision' ? { type: 'VAR' as const, detail: /goal.*(cancel|disallow)|nogoal/.test(classification) ? 'VAR_GOAL_CANCELLED' : 'VAR_OTHER' } :
      eventKind(type === 'card' ? card : type, /owngoal|^own$/.test(classification), classification.includes('penalty'));
    const minute = numeric(e.minute);
    const home = typeof e.is_home === 'boolean' ? e.is_home : e.team_id === row.home_team_id ? true : e.team_id === row.away_team_id ? false : null;
    if (!kind || minute === null || home === null) return [];
    const sub = kind.type === 'SUBST' && !!(e.player_in && e.player_out);
    const playerId = bsdId(sub ? e.player_in_id : e.player_id);
    return [{ ...kind, detail: sub ? 'SUBST_IN_OUT' : kind.detail, providerEventId: null,
      playerProviderId: playerId ? identities.get(playerId) ?? null : null,
      playerName: string(sub ? e.player_in : e.player), assistName: string(sub ? e.player_out : e.assist),
      comment: null, detailRaw: string(e.reason ?? e.incident_class ?? e.decision),
      minute, extraMinute: numeric(e.added_time ?? e.extra_time), teamProviderId: (home ? fixture.home : fixture.away).providerId }];
  });
  return events.length ? events : null;
}

export function bsdStats(box: BsdBox | null) {
  if (!box?.stats) return null;
  const { home, away } = box.stats;
  return modernStats([...new Set([...Object.keys(home ?? {}), ...Object.keys(away ?? {})])].map((key) => ({ key, home: home?.[key], away: away?.[key] })));
}

export function bsdPlayers(rows: BsdPlayerStat[] | undefined, row: BsdMatch, fixture: NFixture,
  names: Map<string, BsdPlayer>, identity: Map<string, string>, lineups: NLineup[] | null): NPlayerMatchStat[] | null {
  const players = (rows ?? []).flatMap((p): NPlayerMatchStat[] => {
    const id = bsdId(p.player_id), minutes = numeric(p.minutes_played);
    const side = p.team_id === row.home_team_id ? 'home' : p.team_id === row.away_team_id ? 'away' : null;
    const player = id ? names.get(id) : null;
    if (!id || !side || !player?.name || minutes === null || minutes <= 0) return [];
    const mapped = bsdLineupPlayer(player, identity);
    const team = fixture[side].providerId;
    const lineup = lineups?.find((l) => l.teamProviderId === team);
    const count = (key: string) => { const n = numeric(p[key]); return n && n > 0 ? n : null; };
    return [{ ...emptyPlayerStats(team, mapped.providerId, mapped.name), number: mapped.number, position: mapped.position,
      photoUrl: mapped.photoUrl, minutes, substitute: lineup ? lineup.substitutes.some((x) => x.providerId === mapped.providerId) : null,
      rating: numeric(p.rating), goals: count('goals'), assists: count('goal_assist'), shotsTotal: count('total_shots'),
      shotsOn: count('shots_on_target'), passesTotal: count('total_pass'), passesKey: count('key_pass'),
      tackles: count('total_tackle'), saves: count('saves'), yellow: count('yellow_card'), red: count('red_card') }];
  });
  return players.length ? players : null;
}

export function bsdShots(box: BsdBox | null, fixture: NFixture, names: Map<string, BsdPlayer>, identity: Map<string, string>): NShot[] | null {
  const outcomes: Record<string, NShot['outcome']> = { block: 'blocked', 'blocked-off-line': 'blocked', goal: 'goal', miss: 'off_target', post: 'off_target', save: 'saved' };
  const shots = (box?.shotmap ?? []).flatMap((s): NShot[] => {
    const x = numeric(s.pos?.x), y = numeric(s.pos?.y), minute = numeric(s.min), outcome = outcomes[s.type];
    if (!outcome || s.sit === 'shootout' || x === null || y === null || minute === null || x < 0 || x > 100 || y < 0 || y > 100 || typeof s.home !== 'boolean') return [];
    const id = bsdId(s.player_id);
    return [{ x, y, minute, outcome, extraMinute: numeric(s.added), teamProviderId: (s.home ? fixture.home : fixture.away).providerId,
      playerProviderId: id ? identity.get(id) ?? null : null, playerName: id ? names.get(id)?.name ?? null : null,
      situation: s.sit === 'penalty' ? 'penalty' : /corner|kick|set-piece/.test(s.sit) ? 'set_piece' : 'open_play' }];
  });
  return shots.length ? shots : null;
}

export function bsdHeatmaps(rows: BsdHeatmap[], row: BsdMatch, fixture: NFixture, names: Map<string, BsdPlayer>, identity: Map<string, string>): NPlayerHeatmap[] | null {
  const cols = 12, height = 8;
  const maps = rows.flatMap((map): NPlayerHeatmap[] => {
    const id = String(map.player_id), player = names.get(id);
    const side = map.team_id === row.home_team_id ? 'home' : map.team_id === row.away_team_id ? 'away' : null;
    if (!side || !player || !Array.isArray(map.points)) return [];
    const cells = Array.from({ length: height }, () => Array<number>(cols).fill(0));
    let count = 0;
    for (const point of map.points) {
      const x = numeric(point.x), y = numeric(point.y);
      if (x === null || y === null || x < 0 || x > 100 || y < 0 || y > 100) continue;
      cells[Math.min(height - 1, Math.floor(y * height / 100))][Math.min(cols - 1, Math.floor(x * cols / 100))]++;
      count++;
    }
    return count ? [{ cols, rows: height, cells, playerProviderId: identity.get(id) ?? null, playerName: player.name,
      teamProviderId: fixture[side].providerId }] : [];
  });
  return maps.length ? maps : null;
}
