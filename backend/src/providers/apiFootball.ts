import { config } from '../config.js';
import { query } from '../db/pool.js';
import { log } from '../util/log.js';
import {
  FootballProvider,
  NCompetition,
  NEvent,
  NFixtureAbsence,
  NFixture,
  NFixtureDetail,
  NLineup,
  NotificationType,
  NPlayer,
  NPlayerMatchStat,
  NSourcePrediction,
  NStandingRow,
  NStat,
  NTeam,
  ProviderError,
  QuotaExceededError,
  StatKey,
} from './types.js';

/**
 * Kết nối API-Football v3 (https://www.api-football.com/documentation-v3).
 * Khóa API chỉ nằm ở backend; mobile không bao giờ gọi trực tiếp nhà cung cấp (mục 8, NFR04).
 * Mỗi lần gọi được ghi vào api_call_log cùng hạn mức còn lại (NFR06).
 */
export class ApiFootballProvider implements FootballProvider {
  readonly name = 'api-football' as const;
  readonly ratingSourceLabel = 'API-Football';
  /** API-Football v3 không cung cấp tọa độ cú sút, heatmap hay tracking vị trí (đặc tả mục 12, [4]). */
  readonly coordinatesLabel = null;
  readonly supportsPredictions = true;
  private eventsCoverage = true;
  private batchFixturesSupported = true;
  private requestsPerMinute: number | null = null;
  private requestTimes: number[] = [];
  quotaRemaining: number | null = null;

  supportedNotificationTypes(): NotificationType[] {
    const base: NotificationType[] = ['pre_match', 'kickoff', 'full_time'];
    return this.eventsCoverage ? [...base, 'goal', 'red_card'] : base;
  }

  private async waitForRequestSlot(): Promise<void> {
    while (true) {
      const now = Date.now();
      this.requestTimes = this.requestTimes.filter((time) => now - time < 60_000);
      if (this.requestsPerMinute === null || this.requestTimes.length < this.requestsPerMinute) {
        this.requestTimes.push(now);
        return;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, this.requestTimes[0] + 60_000 - now));
    }
  }

  private async call(endpoint: string, params: Record<string, string | number>): Promise<any[]> {
    if (!config.apiFootball.key) throw new ProviderError('Chưa cấu hình APIFOOTBALL_KEY');
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = `${config.apiFootball.baseUrl}/${endpoint}?${qs}`;
    await this.waitForRequestSlot();
    const started = Date.now();
    let status: number | null = null;
    try {
      const res = await fetch(url, {
        headers: { 'x-apisports-key': config.apiFootball.key },
        signal: AbortSignal.timeout(15000),
      });
      status = res.status;
      const remaining = res.headers.get('x-ratelimit-requests-remaining');
      if (remaining !== null && remaining !== '') this.quotaRemaining = Number(remaining);
      const perMinute = Number(res.headers.get('x-ratelimit-limit'));
      if (Number.isInteger(perMinute) && perMinute > 0) this.requestsPerMinute = perMinute;
      const body: any = await res.json();
      const errors = body?.errors;
      const hasErrors = errors && (Array.isArray(errors) ? errors.length > 0 : Object.keys(errors).length > 0);
      if (res.status === 429 || (hasErrors && JSON.stringify(errors).toLowerCase().includes('limit'))) {
        throw new QuotaExceededError(JSON.stringify(errors ?? 'HTTP 429'));
      }
      if (!res.ok || hasErrors) throw new ProviderError(`API-Football ${endpoint}: ${JSON.stringify(errors ?? res.status)}`);
      await this.logCall(endpoint, true, status, Date.now() - started, null);
      return Array.isArray(body.response) ? body.response : [];
    } catch (e) {
      await this.logCall(endpoint, false, status, Date.now() - started, (e as Error).message);
      throw e;
    }
  }

  private async logCall(endpoint: string, ok: boolean, status: number | null, ms: number, error: string | null) {
    try {
      await query(
        `INSERT INTO api_call_log (provider, endpoint, ok, status_code, quota_remaining, duration_ms, error)
         VALUES ('api-football', $1, $2, $3, $4, $5, $6)`,
        [endpoint, ok, status, this.quotaRemaining, ms, error],
      );
    } catch (e) {
      log.warn('api-football', 'Không ghi được api_call_log', (e as Error).message);
    }
  }

  async listCompetitions(): Promise<NCompetition[]> {
    const out: NCompetition[] = [];
    for (const { leagueId, season } of config.apiFootball.leagues) {
      const rows = await this.call('leagues', { id: leagueId, season });
      const r = rows[0];
      if (!r) continue;
      const seasons = (r.seasons ?? []).map((s: any) => ({
        year: s.year,
        label: s.start && s.end && s.start.slice(0, 4) !== s.end.slice(0, 4) ? `${s.start.slice(0, 4)}/${s.end.slice(0, 4)}` : String(s.year),
        startDate: s.start ?? null,
        endDate: s.end ?? null,
        current: s.year === season,
      }));
      const cov = (r.seasons ?? []).find((s: any) => s.year === season)?.coverage;
      if (cov?.fixtures && cov.fixtures.events === false) this.eventsCoverage = false;
      out.push({
        providerId: String(r.league.id),
        name: r.league.name,
        country: r.country?.name ?? null,
        type: String(r.league.type).toLowerCase() === 'cup' ? 'cup' : 'league',
        logoUrl: r.league.logo ?? null,
        hasStandings: cov ? Boolean(cov.standings) : true,
        seasons: seasons.filter((s: any) => s.year === season),
      });
    }
    return out;
  }

  async listFixtures(competitionProviderId: string, seasonYear: number): Promise<NFixture[]> {
    const rows = await this.call('fixtures', { league: competitionProviderId, season: seasonYear });
    return rows.map((r) => mapFixture(r));
  }

  async listTeams(competitionProviderId: string, seasonYear: number): Promise<NTeam[]> {
    const rows = await this.call('teams', { league: competitionProviderId, season: seasonYear });
    return rows.map((r) => mapTeam(r.team, r.venue));
  }

  async getFixtureAbsences(fixtureProviderId: string): Promise<NFixtureAbsence[]> {
    const rows = await this.call('injuries', { fixture: fixtureProviderId });
    return rows.flatMap((row) => {
      const player = row.player;
      if (String(row.fixture?.id) !== fixtureProviderId || row.team?.id == null || !player?.name) return [];
      return [{
        teamProviderId: String(row.team.id),
        playerProviderId: player.id == null ? null : String(player.id),
        name: String(player.name),
        reason: typeof player.reason === 'string' ? player.reason.trim() || null : null,
        questionable: String(player.type).toLowerCase() === 'questionable',
      }];
    });
  }

  async getFixtureDetails(providerIds: string[]): Promise<NFixtureDetail[]> {
    const out: NFixtureDetail[] = [];
    // Gói hỗ trợ ids: tối đa 20 trận/lần. Gói Free dùng id để tải từng trận.
    for (let i = 0; i < providerIds.length; i += 20) {
      const chunk = providerIds.slice(i, i + 20);
      if (chunk.length > 1 && this.batchFixturesSupported) {
        try {
          const rows = await this.call('fixtures', { ids: chunk.join('-') });
          for (const r of rows) out.push(mapDetail(r));
          continue;
        } catch (e) {
          if (!(e instanceof ProviderError) || !/free plans do not have access to the ids parameter/i.test(e.message)) throw e;
          this.batchFixturesSupported = false;
          this.requestsPerMinute = Math.min(this.requestsPerMinute ?? 10, 10);
          log.info('api-football', 'Gói Free không hỗ trợ ids — chuyển sang tải từng trận, tối đa 10 request/phút');
        }
      }
      for (const id of chunk) {
        const rows = await this.call('fixtures', { id });
        for (const r of rows) out.push(mapDetail(r));
      }
    }
    return out;
  }

  async getStandings(competitionProviderId: string, seasonYear: number): Promise<NStandingRow[] | null> {
    const rows = await this.call('standings', { league: competitionProviderId, season: seasonYear });
    const groups: any[][] = rows[0]?.league?.standings ?? [];
    if (!groups.length) return null;
    const out: NStandingRow[] = [];
    for (const group of groups) {
      for (const s of group) {
        out.push({
          team: mapTeam(s.team),
          group: groups.length > 1 ? String(s.group ?? '') : '',
          rank: s.rank,
          points: s.points,
          played: s.all?.played ?? 0,
          win: s.all?.win ?? 0,
          draw: s.all?.draw ?? 0,
          lose: s.all?.lose ?? 0,
          goalsFor: s.all?.goals?.for ?? 0,
          goalsAgainst: s.all?.goals?.against ?? 0,
          form: s.form ?? null,
        });
      }
    }
    return out;
  }

  /** GET /predictions?fixture= — phần trăm thắng/hòa/thua và lời khuyên do API-Football tính. */
  async getPrediction(fixtureProviderId: string): Promise<NSourcePrediction | null> {
    const rows = await this.call('predictions', { fixture: fixtureProviderId });
    const p = rows[0]?.predictions;
    if (!p) return null;
    const pct = (v: unknown) => (v == null ? null : parseStatValue(v));
    return {
      percentHome: pct(p.percent?.home),
      percentDraw: pct(p.percent?.draw),
      percentAway: pct(p.percent?.away),
      advice: p.advice ?? null,
      winnerName: p.winner?.name ?? null,
      winnerComment: p.winner?.comment ?? null,
    };
  }

  async getSquad(teamProviderId: string): Promise<NPlayer[] | null> {
    const rows = await this.call('players/squads', { team: teamProviderId });
    const players: any[] = rows[0]?.players ?? [];
    if (!players.length) return null;
    return players.map((p) => ({
      providerId: String(p.id),
      name: p.name,
      position: p.position ?? null,
      number: p.number ?? null,
      nationality: null,
      age: p.age ?? null,
    }));
  }
}

function mapTeam(t: any, venue?: any): NTeam {
  return {
    providerId: String(t.id),
    name: t.name,
    shortName: t.code ?? null,
    country: t.country ?? null,
    founded: t.founded ?? null,
    venueName: venue?.name ?? null,
    venueCity: venue?.city ?? null,
    logoUrl: t.logo ?? null,
  };
}

function mapFixture(r: any): NFixture {
  const st = r.fixture.status ?? {};
  return {
    providerId: String(r.fixture.id),
    competitionProviderId: String(r.league.id),
    seasonYear: r.league.season,
    round: r.league.round ?? null,
    kickoffAt: new Date(r.fixture.timestamp * 1000).toISOString(),
    statusCode: st.short ?? 'NS',
    elapsed: st.elapsed ?? null,
    elapsedExtra: st.extra ?? null,
    home: mapTeam(r.teams.home),
    away: mapTeam(r.teams.away),
    homeGoals: r.goals?.home ?? null,
    awayGoals: r.goals?.away ?? null,
    htHome: r.score?.halftime?.home ?? null,
    htAway: r.score?.halftime?.away ?? null,
    ftHome: r.score?.fulltime?.home ?? null,
    ftAway: r.score?.fulltime?.away ?? null,
    venueName: r.fixture.venue?.name ?? null,
    venueCity: r.fixture.venue?.city ?? null,
    referee: r.fixture.referee ?? null,
  };
}

const VAR_MAP: [RegExp, string][] = [
  [/goal (cancelled|disallowed)/i, 'VAR_GOAL_CANCELLED'],
  [/goal confirmed/i, 'VAR_GOAL_CONFIRMED'],
  [/penalty confirmed/i, 'VAR_PENALTY_CONFIRMED'],
  [/penalty cancelled/i, 'VAR_PENALTY_CANCELLED'],
  [/card (upgrade|reviewed|changed)|red card/i, 'VAR_CARD_CHANGED'],
  [/review|check/i, 'VAR_CHECK'],
];

export function mapApiFootballEvent(e: any): NEvent | null {
  const type = String(e.type ?? '').toLowerCase();
  const raw = e.detail ?? null;
  let t: NEvent['type'];
  let detail: string;
  if (type === 'goal') {
    t = 'GOAL';
    detail = /own/i.test(raw) ? 'OWN_GOAL' : /missed/i.test(raw) ? 'MISSED_PENALTY' : /penalty/i.test(raw) ? 'PENALTY_GOAL' : 'NORMAL_GOAL';
  } else if (type === 'card') {
    t = 'CARD';
    detail = /second/i.test(raw) ? 'SECOND_YELLOW' : /red/i.test(raw) ? 'RED' : 'YELLOW';
  } else if (type === 'subst') {
    t = 'SUBST';
    detail = 'SUBSTITUTION'; // không khẳng định chiều vào/ra khi nguồn không nêu rõ
  } else if (type === 'var') {
    t = 'VAR';
    detail = VAR_MAP.find(([re]) => re.test(raw ?? ''))?.[1] ?? 'VAR_OTHER';
  } else {
    return null;
  }
  return {
    providerEventId: null, // API-Football không có mã sự kiện ổn định → dùng dấu vân tay (BR04)
    type: t,
    detail,
    detailRaw: raw,
    comment: e.comments ?? null,
    minute: e.time?.elapsed ?? 0,
    extraMinute: e.time?.extra ?? null,
    teamProviderId: String(e.team?.id ?? ''),
    playerProviderId: e.player?.id != null ? String(e.player.id) : null,
    playerName: e.player?.name ?? null,
    assistName: e.assist?.name ?? null,
  };
}

const STAT_MAP: Record<string, StatKey> = {
  'Ball Possession': 'possession',
  'Total Shots': 'total_shots',
  'Shots on Goal': 'shots_on_target',
  'Corner Kicks': 'corners',
  Fouls: 'fouls',
  'Yellow Cards': 'yellow_cards',
  'Red Cards': 'red_cards',
  expected_goals: 'expected_goals',
};

function parseStatValue(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const n = Number(String(v).replace('%', '').trim());
  return Number.isFinite(n) ? n : null;
}

function mapDetail(r: any): NFixtureDetail {
  const fixture = mapFixture(r);
  const events: NEvent[] | null = Array.isArray(r.events)
    ? r.events.map(mapApiFootballEvent).filter((e: NEvent | null): e is NEvent => e !== null)
    : null;

  let stats: NStat[] | null = null;
  if (Array.isArray(r.statistics) && r.statistics.length === 2) {
    const [h, a] = r.statistics;
    const pick = (side: any) => {
      const m = new Map<StatKey, number | null>();
      for (const s of side.statistics ?? []) {
        const key = STAT_MAP[s.type];
        if (key) m.set(key, parseStatValue(s.value));
      }
      return m;
    };
    const hm = pick(h);
    const am = pick(a);
    stats = [];
    for (const key of new Set<StatKey>([...hm.keys(), ...am.keys()])) {
      stats.push({ key, home: hm.get(key) ?? null, away: am.get(key) ?? null });
    }
  }

  const lineups: NLineup[] | null =
    Array.isArray(r.lineups) && r.lineups.length
      ? r.lineups.map((l: any) => ({
          teamProviderId: String(l.team.id),
          formation: l.formation ?? null,
          coach: l.coach?.name ?? null,
          startXI: (l.startXI ?? []).map(mapLineupPlayer),
          substitutes: (l.substitutes ?? []).map(mapLineupPlayer),
        }))
      : null;

  // Thống kê cầu thủ: chỉ lấy cầu thủ đã ra sân (minutes > 0); rating giữ nguyên null nếu nguồn không chấm
  let players: NPlayerMatchStat[] | null = null;
  if (Array.isArray(r.players) && r.players.length) {
    players = [];
    for (const side of r.players) {
      for (const pl of side.players ?? []) {
        const st = pl.statistics?.[0] ?? {};
        const minutes = st.games?.minutes ?? null;
        if (!minutes) continue;
        players.push({
          teamProviderId: String(side.team?.id ?? ''),
          playerProviderId: pl.player?.id != null ? String(pl.player.id) : null,
          name: pl.player?.name ?? 'Chưa rõ',
          number: st.games?.number ?? null,
          position: st.games?.position ?? null,
          substitute: st.games?.substitute ?? null,
          minutes,
          rating: parseStatValue(st.games?.rating),
          goals: st.goals?.total ?? null,
          assists: st.goals?.assists ?? null,
          shotsTotal: st.shots?.total ?? null,
          shotsOn: st.shots?.on ?? null,
          passesTotal: st.passes?.total ?? null,
          passesKey: st.passes?.key ?? null,
          tackles: st.tackles?.total ?? null,
          saves: st.goals?.saves ?? null,
          yellow: st.cards?.yellow ?? null,
          red: st.cards?.red ?? null,
        });
      }
    }
  }

  return { fixture, events, stats, lineups, players };
}

function mapLineupPlayer(p: any) {
  return {
    providerId: p.player?.id != null ? String(p.player.id) : null,
    name: p.player?.name ?? 'Chưa rõ',
    number: p.player?.number ?? null,
    position: p.player?.pos ?? null,
    grid: typeof p.player?.grid === 'string' && /^[1-9]\d*:[1-9]\d*$/.test(p.player.grid) ? p.player.grid : null,
  };
}
