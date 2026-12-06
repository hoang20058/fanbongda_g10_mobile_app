import { config } from '../config.js';
import { cache } from '../cache.js';
import { keyOf, modernStats, numeric, string } from './modernMapping.js';
import { ProviderHttp, SourceHttpError } from './providerHttp.js';
import type { NFixture, NStandingRow, NTeam } from './types.js';

type Ref = { id: string; name: string };
type Match = {
  id: string;
  utc_date: string;
  status: string;
  home_team: Ref;
  away_team: Ref;
  score: {
    home: number | null; away: number | null; regulation?: { home: number; away: number } | null;
    after_extra_time?: { home: number; away: number } | null;
    went_to_extra_time?: boolean | null; went_to_penalties?: boolean | null;
    half_time_home?: number | null; half_time_away?: number | null;
  };
};
type Clock = { match_status: string; elapsed_minutes?: number | null; home_goals?: number | null; away_goals?: number | null; ht_score?: string | null };
type Stat = { all?: { home?: number; away?: number } | null };
type Standing = { team: Ref; position: number; matches_played: number; wins: number; draws: number; losses: number;
  goals_for: number; goals_against: number; points: number; group_label?: string | null };
type Absence = { player_id: string; reason: string | null; active: boolean; start_date: string | null;
  status?: string | null; end_date?: string | null; competition?: Ref | null };
type SquadPlayer = Ref & { position?: string; current_team?: { id: string; jersey_number?: number } };

const statuses: Record<string, string> = {
  scheduled: 'NS', live: 'LIVE', finished: 'FT', postponed: 'PST', cancelled: 'CANC',
  first_half: '1H', halftime: 'HT', second_half: '2H', extra_time: 'ET',
  penalties: 'P', suspended: 'SUSP', in_progress: 'LIVE', not_started: 'NS',
};

export class SoccerDataClient {
  readonly configured = !!config.soccerData.key;
  private readonly http = new ProviderHttp('soccer-data', 'https://api.soccer-data.co/v1', config.soccerData.key, 250, 10);
  private readonly dates = new Map<string, { expires: number; matches: Match[] }>();
  private readonly seasons = new Map<string, Map<number, string>>();
  private readonly details = new Map<string, number>();
  private readonly tables = new Map<string, { expires: number; rows: Standing[] }>();

  async currentAbsences(teamId: string, kickoffAt: string, competitionId: string) {
    const root = `/teams/${encodeURIComponent(teamId)}`;
    const key = `soccer-data:absences:${teamId}`;
    let data = await cache.getJson<{ injuries: Absence[]; suspensions: Absence[] }>(key);
    if (!data) {
      data = await this.http.optional<{ injuries: Absence[]; suspensions: Absence[] }>(`${root}/injuries-suspensions`, [403, 404]);
      if (!data) return null;
      await cache.setJson(key, data, 3600);
    }
    const kickoff = Date.parse(kickoffAt);
    const applies = (a: Absence) => a.active && (!a.start_date || Date.parse(a.start_date) <= kickoff) &&
      (!a.end_date || Date.parse(a.end_date) >= kickoff);
    const items = [
      ...data.injuries.filter(applies).map((a) => ({ ...a, fallback: 'injury', questionable: a.status !== 'out' })),
      ...data.suspensions.filter((a) => applies(a) && (a.reason === 'national_team' || a.competition?.id === competitionId))
        .map((a) => ({ ...a, fallback: 'suspension', questionable: false })),
    ];
    if (!items.length) return [];
    const squadKey = `soccer-data:squad:${teamId}`;
    let squad = await cache.getJson<SquadPlayer[]>(squadKey);
    if (!squad) {
      squad = await this.http.optional<SquadPlayer[]>(`${root}/players`, [403, 404]);
      if (!squad) return null;
      await cache.setJson(squadKey, squad, 86_400);
    }
    const players = new Map(squad.filter((p) => p.current_team?.id === teamId).map((p) => [p.id, p]));
    return items.flatMap((a) => {
      const p = players.get(a.player_id);
      return p?.name ? [{ name: p.name, reason: a.reason ?? a.fallback, questionable: a.questionable,
        number: numeric(p.current_team?.jersey_number), position: string(p.position) }] : [];
    });
  }

  private async seasonId(competitionId: string, year: number) {
    let seasons = this.seasons.get(competitionId);
    if (!seasons?.has(year)) {
      const { data } = await this.http.get<{ id: string; start_year: number }[]>(`/competitions/${encodeURIComponent(competitionId)}/seasons`);
      seasons = new Map(data.filter((s) => s.start_year != null).map((s) => [s.start_year, s.id]));
      this.seasons.set(competitionId, seasons);
    }
    return seasons.get(year) ?? null;
  }

  async candidates(competitionId: string, kickoffAt: string, year: number) {
    const day = kickoffAt.slice(0, 10);
    const key = `${competitionId}:${year}:${day}`;
    const cached = this.dates.get(key);
    if (cached && cached.expires > Date.now()) return cached.matches;
    const season = await this.seasonId(competitionId, year);
    if (!season) return [];
    const { data, meta, stale } = await this.http.get<Match[]>('/matches', {
      competition_id: competitionId, season_id: season,
      date_from: day, date_to: day, per_page: '100',
    });
    if (stale) return [];
    if (!Array.isArray(data) || Number(meta?.total_pages ?? 1) > 1) throw new SourceHttpError(409, 'AMBIGUOUS_MATCH_LIST', 'soccer-data');
    this.dates.set(key, { expires: Date.now() + 3_600_000, matches: data });
    return data;
  }

  async detail(id: string, original: NFixture, expectedHome: string, expectedAway: string) {
    const cached = this.details.get(id);
    if (cached && cached > Date.now()) {
      // Không ghi lại cùng bản nguồn phụ như một cập nhật mới.
      return null;
    }
    const path = `/matches/${encodeURIComponent(id)}`;
    const result = await this.http.get<Match>(path);
    if (result.stale) return null;
    const m = result.data;
    if (m.id !== id || m.home_team?.id !== expectedHome || m.away_team?.id !== expectedAway || !m.score) return null;
    let clock: Clock | undefined;
    let stats: Record<string, Stat> = {};
    if (m.status === 'live') {
      const live = await this.http.optional<{ meta: Clock; stats: Record<string, Stat> }>(`${path}/live-stats`, [404, 409]);
      clock = live?.meta;
      stats = live?.stats ?? {};
    } else if (m.status === 'finished') {
      const resultStats = await this.http.optional<{ overview: Record<string, Stat> }>(`${path}/stats`, [403, 404, 429, 500, 502, 503, 504]);
      stats = resultStats?.overview ?? {};
    }
    const officialFinal = m.status === 'finished';
    const regulation = m.score.regulation;
    const ht = clock?.ht_score?.match(/^(\d+)\s*[-:]\s*(\d+)$/);
    const statusCode = officialFinal && m.score.went_to_penalties ? 'PEN'
      : officialFinal && m.score.went_to_extra_time ? 'AET' : statuses[clock?.match_status === 'finished' ? m.status : clock?.match_status ?? m.status];
    if (!statusCode) return null;
    const next = {
      fixture: {
        ...original, statusCode,
        // ID và giờ lịch luôn lấy từ bản PitchAPI đã ghi nhận.
        elapsed: numeric(clock?.elapsed_minutes), elapsedExtra: null,
        homeGoals: numeric(clock?.home_goals ?? m.score.after_extra_time?.home ?? m.score.home),
        awayGoals: numeric(clock?.away_goals ?? m.score.after_extra_time?.away ?? m.score.away),
        htHome: numeric(m.score.half_time_home ?? ht?.[1]) ?? original.htHome,
        htAway: numeric(m.score.half_time_away ?? ht?.[2]) ?? original.htAway,
        ftHome: officialFinal ? numeric(regulation?.home) ?? original.ftHome : null,
        ftAway: officialFinal ? numeric(regulation?.away) ?? original.ftAway : null,
      },
      stats: modernStats(Object.entries(stats).map(([key, value]) => ({ key, home: value?.all?.home, away: value?.all?.away }))),
    };
    this.details.set(id, Date.now() + (officialFinal ? 3600_000 : 300_000));
    return next;
  }

  async standings(competitionId: string, year: number, teams: NTeam[]): Promise<NStandingRow[] | null> {
    const season = await this.seasonId(competitionId, year);
    if (!season) return null;
    let cached = this.tables.get(season);
    if (!cached || cached.expires <= Date.now()) {
      const rows = await this.http.optional<Standing[]>(`/competitions/${encodeURIComponent(competitionId)}/seasons/${encodeURIComponent(season)}/standings`, [403, 404]);
      if (!rows?.length) return null;
      cached = { expires: Date.now() + 4 * 3600_000, rows };
      this.tables.set(season, cached);
    }
    // Khi nguồn cùng trả bảng đang thi đấu và bảng 0 trận, ưu tiên dòng đã thi đấu cho cùng đội.
    const distinct = new Map<string, Standing>();
    for (const row of cached.rows) {
      const key = `${row.group_label ?? ''}:${row.team.id}`;
      const existing = distinct.get(key);
      if (!existing || row.matches_played > existing.matches_played) distinct.set(key, row);
    }
    const rows: NStandingRow[] = [];
    const mapped = new Set<string>();
    for (const r of distinct.values()) {
      const candidates = teams.filter((t) => teamKey(t.name) === teamKey(r.team.name));
      if (candidates.length !== 1 || !Number.isInteger(r.position)) return null;
      const key = `${r.group_label ?? ''}:${candidates[0].providerId}`;
      if (mapped.has(key)) return null;
      mapped.add(key);
      rows.push({ team: candidates[0], group: r.group_label ?? '', rank: r.position, points: r.points,
        played: r.matches_played, win: r.wins, draw: r.draws, lose: r.losses, goalsFor: r.goals_for, goalsAgainst: r.goals_against, form: null });
    }
    return rows.sort((a, b) => a.group.localeCompare(b.group) || a.rank - b.rank);
  }
}

export function teamKey(name: string) {
  const key = keyOf(name.normalize('NFD').replace(/\p{Diacritic}/gu, ''));
  switch (key) {
    case 'manutd': case 'manunited': return 'manchesterunited';
    case 'mancity': return 'manchestercity';
    case 'newcastle': return 'newcastleunited';
    case 'westham': return 'westhamunited';
    case 'tottenham': case 'spurs': return 'tottenhamhotspur';
    case 'wolves': case 'wolverhampton': return 'wolverhamptonwanderers';
    case 'brighton': return 'brightonandhovealbion';
    case 'nottingham': case 'nottmforest': return 'nottinghamforest';
    case 'bournemouth': return 'afcbournemouth';
    case 'racingdesantander': return 'racingsantander';
    case 'deportivolacoruna': return 'deportivoacoruna';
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
