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

export function teamKey(name: string) {
  const key = keyOf(name.normalize('NFD').replace(/\p{Diacritic}/gu, ''));
  switch (key) {
    case 'liverpoolfc': return 'liverpool';
    case 'sscnapoli': return 'napoli';
    case 'losclille': return 'lille';
    case 'asroma': return 'roma';
    case 'deportivodeacoruna': return 'deportivoacoruna';
    case 'manutd': case 'manunited': return 'manchesterunited';
    case 'mancity': return 'manchestercity';
    case 'newcastle': return 'newcastleunited';
    case 'westham': return 'westhamunited';
    case 'tottenham': case 'spurs': return 'tottenhamhotspur';
    case 'wolves': case 'wolverhampton': return 'wolverhamptonwanderers';
    case 'brighton': return 'brightonandhovealbion';
    case 'nottingham': case 'nottmforest': return 'nottinghamforest';
    case 'bournemouth': return 'afcbournemouth';
    case 'brightonhovealbion': return 'brightonandhovealbion';
    case 'athleticbilbao': case 'athleticclubdebilbao': return 'athleticclub';
    case 'rcdceltadevigo': case 'celtadevigo': return 'celtavigo';
    case 'realbetisbalompie': return 'realbetis';
    case 'udlaspalmas': return 'laspalmas';
    case 'realvalladolidcf': return 'realvalladolid';
    case 'realracingclub': case 'racingdesantander': return 'racingsantander';
    case 'deportivodelacoruna': case 'deportivolacoruna': return 'deportivoacoruna';
    case 'fcbarcelona': return 'barcelona';
    case 'malagacf': return 'malaga';
    case 'levanteud': return 'levante';
    case 'gironafc': return 'girona';
    case 'fcbayernmunchen': return 'bayernmunchen';
    case 'bayer04leverkusen': return 'bayerleverkusen';
    case 'scfreiburg': return 'freiburg';
    case 'svwerderbremen': return 'werderbremen';
    case 'fcaugsburg': return 'augsburg';
    case '1fsvmainz05': return 'mainz05';
    case 'scpaderborn07': return 'paderborn';
    case 'tsghoffenheim': return 'hoffenheim';
    case 'sv07elversberg': return 'elversberg';
    case 'fcschalke04': return 'schalke04';
    case '1fcunionberlin': return 'unionberlin';
    case 'borussiamgladbach': return 'borussiamonchengladbach';
    case 'vflwolfsburg': return 'wolfsburg';
    case '1fcheidenheim': case 'fcheidenheim': return 'heidenheim';
    case 'fcstpauli': return 'stpauli';
    case 'sporting': return 'sportingcp';
    case 'clubbruggekv': return 'clubbrugge';
    case 'vikingfk': return 'viking';
    case 'rclens': return 'lens';
    case 'skslaviapraha': return 'slaviaprague';
    case 'skslovanbratislava': return 'slovanbratislava';
    case 'olympiacosfc': return 'olympiacos';
    case 'asmonaco': return 'monaco';
    case 'olympiquedemarseille': return 'marseille';
    case 'royaleunionsaintgilloise': case 'unionstgilloise': return 'unionsaintgilloise';
    case 'afcajax': return 'ajax';
    case 'qarabagfk': return 'qarabag';
    default: return key;
  }
}
