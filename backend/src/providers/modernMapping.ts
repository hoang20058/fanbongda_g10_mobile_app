import type { NEvent, NPlayerMatchStat, NStat, NTeam, StatKey } from './types.js';

export function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?%?$/.test(value.trim())) return null;
  return Number(value.trim().replace(/%$/, ''));
}

export function string(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function httpsImage(value: unknown): string | null {
  const url = string(value);
  return url?.startsWith('https://') ? url : null;
}

export function modernTeam(value: { id: string; name: string; image_url?: string | null; short_name?: string | null }): NTeam {
  return {
    providerId: value.id, name: value.name, shortName: value.short_name ?? null,
    country: null, founded: null, venueName: null, venueCity: null, logoUrl: httpsImage(value.image_url),
  };
}

const statKeys: Record<string, StatKey> = {
  ballpossession: 'possession', possession: 'possession', totalshots: 'total_shots',
  shotsontarget: 'shots_on_target', cornerkicks: 'corners', corners: 'corners',
  fouls: 'fouls', foulscommitted: 'fouls', yellowcards: 'yellow_cards', redcards: 'red_cards',
  expectedgoals: 'expected_goals', xg: 'expected_goals',
};

export const keyOf = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

export function modernStats(rows: { key: string; home: unknown; away: unknown }[]): NStat[] | null {
  const values = new Map<StatKey, NStat>();
  for (const row of rows) {
    const key = statKeys[keyOf(row.key)];
    const home = numeric(row.home);
    const away = numeric(row.away);
    if (key && (home !== null || away !== null)) values.set(key, { key, home, away });
  }
  return values.size ? [...values.values()] : null;
}

export function emptyPlayerStats(teamProviderId: string, playerProviderId: string | null, name: string): NPlayerMatchStat {
  return { teamProviderId, playerProviderId, name, number: null, position: null, substitute: null, minutes: null,
    rating: null, goals: null, assists: null, shotsTotal: null, shotsOn: null, passesTotal: null,
    passesKey: null, tackles: null, saves: null, yellow: null, red: null };
}

export function eventKind(raw: string, own = false, penalty = false): Pick<NEvent, 'type' | 'detail'> | null {
  switch (keyOf(raw)) {
    case 'goal': return { type: 'GOAL', detail: own ? 'OWN_GOAL' : penalty ? 'PENALTY_GOAL' : 'NORMAL_GOAL' };
    case 'owngoal': return { type: 'GOAL', detail: 'OWN_GOAL' };
    case 'penalty': case 'penaltyscored': return { type: 'GOAL', detail: 'PENALTY_GOAL' };
    case 'penaltymissed': case 'penaltysaved': case 'missedpenalty': return { type: 'GOAL', detail: 'MISSED_PENALTY' };
    case 'yellowcard': return { type: 'CARD', detail: 'YELLOW' };
    case 'redcard': return { type: 'CARD', detail: 'RED' };
    case 'secondyellow': case 'yellowredcard': return { type: 'CARD', detail: 'SECOND_YELLOW' };
    case 'substitution': return { type: 'SUBST', detail: 'SUBSTITUTION' };
    case 'var': return { type: 'VAR', detail: 'VAR_OTHER' };
    default: return null;
  }
}
