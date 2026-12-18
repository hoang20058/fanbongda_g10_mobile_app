import { config } from '../config.js';
import { cache } from '../cache.js';
import { query } from '../db/pool.js';
import { log } from '../util/log.js';
import { fixtureLink, resolveBsdPlayers, resolveBsdTeamNames, resolveBsdTeams, saveFixtureLink, type FixtureLink } from './bsdIdentity.js';
import { bsdEvents, bsdHeatmaps, bsdId, bsdImage, BSD_LABEL, BSD_ORIGIN, bsdLineups, bsdMatchState, bsdPlayers, bsdShots, bsdStats,
  type BsdBox, type BsdHeatmap, type BsdLineups, type BsdMatch, type BsdPlayer, type BsdPlayerStat } from './bsdMapping.js';
import { coveredCompetition, coveredCompetitions } from './coveredCompetitions.js';
import { bsdPlayerBio, bsdPlayerCareer, bsdPlayerEvent, bsdPlayerMatchStats, bsdPlayerNationalRecord, bsdPlayerTransfers,
  bsdPlayerValues, playerClub } from './bsdPlayerProfile.js';
import { numeric, string, teamKey } from './modernMapping.js';
import { PitchApiProvider } from './pitchApi.js';
import { ProviderHttp, SourceHttpError } from './providerHttp.js';
import { PITCHAPI_DETAIL_VERSION, statusGroupOf } from './types.js';
import type { FootballProvider, NCompetition, NFixture, NFixtureAbsence, NFixtureDetail, NMeeting, NPlayer, NSeasonLeader, NStandingRow } from './types.js';

type Season = { id: number; year: number; start_date?: string; end_date?: string; is_current: boolean };
type TableRow = { team_id: number; team_name?: string; position: number; played: number; won: number; drawn: number; lost: number; gf: number; ga: number; pts: number; form: string; live?: boolean };
type TableGroup = { name?: string; group?: string; group_name?: string; standings?: TableRow[]; rows?: TableRow[] };
type Leader = { player_id: number; player_name: string; team_id: number; team_name?: string; position: string; rank: number; value: number; matches: number };
type CachedSeason = { fixtures: NFixture[]; season: Season; expires: number };
const DAY_MS = 86_400_000;
const EVENTS_PAGE_SIZE = 200;

function playerProfile(p: BsdPlayer, providerId: string): NPlayer {
  const id = bsdId(p.id);
  return { providerId, name: p.name, position: string(p.position), number: numeric(p.jersey_number),
    nationality: string(p.nationality), age: null, photoUrl: id ? bsdImage('player', id) : null };
}

function matchKey(kickoff: string, home: string, away: string) {
  return `${Date.parse(kickoff)}:${teamKey(home)}:${teamKey(away)}`;
}

export class BsdProvider implements FootballProvider {
  // Dùng namespace hiện có để giữ khóa ngoại và liên kết yêu thích trên các bản cũ.
  readonly name = 'pitchapi' as const;
  readonly coordinatesLabel = BSD_LABEL;
  readonly ratingSourceLabel = BSD_LABEL;
  readonly predictionSourceLabel = BSD_LABEL;
  readonly supportsPredictions = true;
  private readonly pitch = new PitchApiProvider();
  private readonly http = new ProviderHttp('bsd', `${BSD_ORIGIN}/api/v2`, config.bsd.key, 120, 'token');
  private readonly seasons = new Map<string, CachedSeason>();
  private readonly lineups = new Map<string, { value: BsdLineups; expires: number }>();
  private readonly squads = new Map<string, { players: BsdPlayer[]; expires: number }>();
  private readonly liveDetails = new Map<string, { state: string; expires: number }>();
  private readonly seasonCatalog = new Map<number, { items: Season[]; expires: number }>();
  private readonly pendingSeasons = new Map<number, Promise<Season[]>>();
  private usingPitchSchedule = false;

  get quotaRemaining() { return config.bsd.key ? this.http.quotaRemaining : this.pitch.quotaRemaining; }
  get configured() { return !!config.bsd.key; }
  supportedNotificationTypes(): ReturnType<FootballProvider['supportedNotificationTypes']> {
    return ['pre_match', 'kickoff', 'goal', 'red_card', 'full_time'];
  }

  async listCompetitions(): Promise<NCompetition[]> {
    const competitions: NCompetition[] = [];
    let failure: unknown;
    this.usingPitchSchedule = false;
    if (config.bsd.key) for (const [key, league] of Object.entries(coveredCompetitions)) {
      const available: NCompetition['seasons'] = [];
      try {
        const seasons = await this.getSeasons(league.bsdId);
        const current = seasons.find((s) => s.is_current && Number.isInteger(s.year));
        if (!current) throw new SourceHttpError(503, 'INVALID_SEASON_LIST', 'bsd');
        for (const season of [current, ...seasons.filter((s) => s.year === current.year - 1).slice(0, 1)]) {
          try {
            const cached = this.seasons.get(`${key}:${season.year}`);
            if (!cached || cached.season.id !== season.id || cached.expires <= Date.now()) await this.loadSeason(key, league.bsdId, season);
          } catch (error) {
            failure = error;
            log.warn('bsd', `Chưa tải được lịch ${league.name} mùa ${season.year}`, (error as Error).message);
          }
          if (this.seasons.get(`${key}:${season.year}`)?.season.id !== season.id) continue;
          available.push({ year: season.year, label: `${season.year}/${season.year + 1}`, current: season.is_current,
            startDate: season.start_date ?? null, endDate: season.end_date ?? null });
        }
      } catch (error) {
        failure = error;
        log.warn('bsd', `Chưa tải được mùa ${league.name}`, (error as Error).message);
      }
      if (available.some((season) => season.current)) competitions.push({ ...league, providerId: key, hasStandings: true,
        logoUrl: bsdImage('league', String(league.bsdId)), seasons: available });
    }
    if (competitions.length) return competitions;
    // Lịch đã lưu vẫn phục vụ app khi BSD chưa có token hoặc gián đoạn. Cài mới có thể dùng PitchAPI để nạp lịch.
    const saved = await query('SELECT 1 FROM competitions WHERE provider = $1 LIMIT 1', [this.name]);
    if (saved.length) {
      if (failure) throw failure;
      return [];
    }
    if (this.pitch.configured) {
      this.usingPitchSchedule = true;
      return this.pitch.listCompetitions();
    }
    throw failure ?? new SourceHttpError(401, 'KEY_NOT_CONFIGURED', 'bsd');
  }

  private async fixturePages(filters: Record<string, string>) {
    const rows: BsdMatch[] = [];
    const seen = new Set<number>();
    const reconciliation = !!filters.date_from;
    let total: number | undefined;
    for (let offset = 0; total === undefined || offset < total; offset += EVENTS_PAGE_SIZE) {
      const { data, stale } = await this.http.get<{ count: number; results: BsdMatch[] }>('/events/', {
        ...filters, limit: String(EVENTS_PAGE_SIZE), offset: String(offset),
      }, reconciliation);
      if (stale || !Array.isArray(data?.results) || !Number.isSafeInteger(data.count) || data.count < 0 ||
          (reconciliation && total !== undefined && data.count !== total) ||
          data.results.length < Math.min(EVENTS_PAGE_SIZE, data.count - offset)) {
        throw new SourceHttpError(503, `INVALID_FIXTURE_PAGE_${offset}_${stale ? 'STALE' : `${data?.count}_${data?.results?.length}`}`, 'bsd');
      }
      total = data.count;
      for (const row of data.results) {
        if (!bsdId(row?.id)) throw new SourceHttpError(503, 'INVALID_FIXTURE_ID', 'bsd');
        if (seen.has(row.id)) {
          if (reconciliation) throw new SourceHttpError(503, 'DUPLICATE_FIXTURE_ID', 'bsd');
          continue;
        }
        seen.add(row.id);
        rows.push(row);
      }
    }
    return rows;
  }

  private async loadSeason(key: string, league: number, season: Season) {
    const rows = await this.fixturePages({ league_id: String(league), season_id: String(season.id) });
    const fixtures = await this.normalizeFixtures(key, league, season, rows);
    if (!fixtures.length) throw new SourceHttpError(503, 'EMPTY_SEASON_SCHEDULE', 'bsd');
    this.seasons.set(`${key}:${season.year}`, { fixtures, season, expires: Date.now() + (season.is_current ? 20 * 60_000 : 24 * 3600_000) });
  }

  /** Lịch theo ngày bắt kịp tỉ số. Feed thay đổi bổ sung các trận bị chuyển ra ngoài ngày đó. */
  async *reconcileFixtures(since: Date, until: Date) {
    const from = new Date(since.getTime() - 5 * 3600_000);
    const utcDay = (time: number | Date) => new Date(time).toISOString().slice(0, 10);
    for (const [key, league] of Object.entries(coveredCompetitions)) {
      const rows = new Map<number, BsdMatch>();
      const replacements = new Map<number, string[]>();
      const filters = { league_id: String(league.bsdId) };
      for (let day = Date.parse(utcDay(from)); day <= until.getTime(); day += 31 * DAY_MS) {
        for (const row of await this.fixturePages({ ...filters, date_from: utcDay(day),
          date_to: utcDay(Math.min(day + 30 * DAY_MS, until.getTime())) })) rows.set(row.id, row);
      }
      const changed = await this.changedFixtureIds(filters, since, until);
      const unresolved = await query<{ source_fixture_id: string }>(`SELECT l.source_fixture_id
        FROM current_fixtures f JOIN competitions c ON c.id=f.competition_id
        JOIN fixture_provider_links l ON l.fixture_id=f.id AND l.source='bsd'
        WHERE f.provider=$1 AND c.provider_id=$2 AND (f.status_group='live' OR
        (f.status_group IN ('scheduled','postponed') AND f.kickoff_at BETWEEN $3 AND $4))`, [this.name, key, from, until]);
      for (const row of unresolved) changed.add(Number(row.source_fixture_id));

      const fetchFixture = async (id: number) => {
        const { data, stale } = await this.http.get<BsdMatch>(`/events/${id}/`, {}, true);
        if (stale || data?.id !== id || data.league_id !== league.bsdId) throw new SourceHttpError(503, 'INVALID_FIXTURE', 'bsd');
        rows.set(id, data);
        return data;
      };
      for (const id of changed) if (!rows.has(id)) await fetchFixture(id);
      for (const first of rows.values()) {
        if (!first.replaced_by) continue;
        const visited = new Set<number>();
        let last = first;
        while (last.replaced_by) {
          if (visited.has(last.id) || !bsdId(last.replaced_by)) throw new SourceHttpError(503, 'INVALID_FIXTURE_REPLACEMENT', 'bsd');
          visited.add(last.id);
          last = rows.get(last.replaced_by) ?? await fetchFixture(last.replaced_by);
        }
        replacements.set(last.id, [...(replacements.get(last.id) ?? []), ...[...visited].map(String)]);
      }

      const seasons = await this.getSeasons(league.bsdId, true);
      const current = seasons.find((s) => s.is_current && Number.isInteger(s.year));
      if (!current) throw new SourceHttpError(503, 'INVALID_SEASON_LIST', 'bsd');
      const bySeason = new Map<number, BsdMatch[]>();
      for (const row of rows.values()) {
        if (row.replaced_by) continue;
        if (row.league_id !== league.bsdId || !bsdId(row.season_id) || !seasons.some((s) => s.id === row.season_id)) {
          throw new SourceHttpError(503, 'INVALID_FIXTURE_SEASON', 'bsd');
        }
        const matches = bySeason.get(row.season_id!) ?? [];
        matches.push(row);
        bySeason.set(row.season_id!, matches);
      }
      const requested = seasons.filter((s) => s.id === current.id || s.year === current.year - 1 || bySeason.has(s.id));
      const competition: NCompetition = { ...league, providerId: key, hasStandings: true, logoUrl: bsdImage('league', String(league.bsdId)),
        seasons: requested.map((s) => ({ year: s.year, label: `${s.year}/${s.year + 1}`, current: s.id === current.id,
          startDate: s.start_date ?? null, endDate: s.end_date ?? null })) };
      const fixtures: NFixture[] = [];
      for (const season of requested) {
        const matches = bySeason.get(season.id);
        if (matches?.length) fixtures.push(...await this.normalizeFixtures(key, league.bsdId, season, matches, replacements, true));
      }
      if (new Set(fixtures.map((f) => f.providerId)).size !== fixtures.length) throw new SourceHttpError(503, 'AMBIGUOUS_FIXTURE_MATCH', 'bsd');
      yield { competition, fixtures };
    }
  }

  private async changedFixtureIds(filters: Record<string, string>, since: Date, until: Date) {
    const ids = new Set<number>();
    let cursor = Math.max(since.getTime() - 60_000, Date.now() - 7 * DAY_MS + 60_000);
    const target = until.getTime();
    while (cursor < target) {
      const { data, stale } = await this.http.get<{ until: string; truncated: boolean; changes: { event_id: number; changed_at: string }[] }>(
        '/fixtures/changes/', { ...filters, since: new Date(cursor).toISOString(), change: 'kickoff,status', limit: '500' }, true);
      if (stale || !Array.isArray(data?.changes) || typeof data.truncated !== 'boolean' || !Number.isFinite(Date.parse(data.until))) {
        throw new SourceHttpError(503, 'INVALID_FIXTURE_CHANGES', 'bsd');
      }
      let boundary = cursor;
      let countAtBoundary = 0;
      for (const item of data.changes) {
        const time = Date.parse(item.changed_at);
        if (!bsdId(item.event_id) || !Number.isFinite(time)) throw new SourceHttpError(503, 'INVALID_FIXTURE_CHANGE', 'bsd');
        if (time <= target) ids.add(item.event_id);
        if (time > boundary) { boundary = time; countAtBoundary = 0; }
        if (time === boundary) countAtBoundary++;
      }
      if (!data.truncated) {
        if (Date.parse(data.until) < target) throw new SourceHttpError(503, 'INCOMPLETE_FIXTURE_CHANGES', 'bsd');
        break;
      }
      if (boundary > target) break;
      // Chừa lại mili giây cuối để các thay đổi có cùng timestamp vẫn được đọc trang sau.
      if (boundary - 1 <= cursor || countAtBoundary >= 500) throw new SourceHttpError(503, 'TRUNCATED_FIXTURE_CHANGES', 'bsd');
      cursor = boundary - 1;
    }
    return ids;
  }

  private async normalizeFixtures(key: string, league: number, season: Season, rows: BsdMatch[], replacements = new Map<number, string[]>(), strict = false) {
    const invalid = (id: string | null): NFixture[] => {
      if (strict) throw new SourceHttpError(503, `UNRESOLVED_FIXTURE_${id ?? 'ID'}`, 'bsd');
      return [];
    };
    const teams = await resolveBsdTeams(rows);
    const saved = await query<{ provider_id: string; kickoff: Date; status_group: string; home: string; away: string; home_id: string; away_id: string; linked: string | null }>(
      `SELECT f.provider_id,f.kickoff_at AS kickoff,f.status_group,h.name AS home,a.name AS away,
         h.provider_id AS home_id,a.provider_id AS away_id,l.source_fixture_id AS linked
       FROM current_fixtures f JOIN competitions c ON f.competition_id=c.id JOIN seasons s ON f.season_id=s.id
       JOIN teams h ON f.home_team_id=h.id JOIN teams a ON f.away_team_id=a.id
       LEFT JOIN fixture_provider_links l ON l.fixture_id=f.id AND l.source='bsd'
       WHERE f.provider=$1 AND c.provider_id=$2 AND s.year=$3`, [this.name, key, season.year],
    );
    const previous = new Map<string, typeof saved>();
    for (const f of saved.filter((f) => !f.linked)) {
      const value = matchKey(f.kickoff.toISOString(), f.home, f.away);
      previous.set(value, [...(previous.get(value) ?? []), f]);
    }
    const fixtureCounts = new Map<string, number>();
    for (const f of rows) {
      if (f.replaced_by || !string(f.home_team) || !string(f.away_team)) continue;
      const value = matchKey(f.event_date, f.home_team, f.away_team);
      fixtureCounts.set(value, (fixtureCounts.get(value) ?? 0) + 1);
    }
    return rows.flatMap((f): NFixture[] => {
      const id = bsdId(f.id), homeId = bsdId(f.home_team_id), awayId = bsdId(f.away_team_id);
      if (f.replaced_by) return [];
      if (f.league_id !== league || f.season_id !== season.id || !id || !homeId || !awayId || homeId === awayId) return invalid(id);
      const home = teams.get(homeId), away = teams.get(awayId);
      const kickoff = Date.parse(f.event_date), state = bsdMatchState(f);
      if (!home || !away || !state || !Number.isFinite(kickoff)) return invalid(id);
      const match = matchKey(f.event_date, f.home_team, f.away_team);
      const choices = previous.get(match) ?? [];
      const linked = saved.find((x) => x.linked === id) ?? saved.find((x) => x.linked && replacements.get(f.id)?.includes(x.linked));
      if (linked && ((linked.home_id !== home.providerId && teamKey(linked.home) !== teamKey(home.name)) ||
          (linked.away_id !== away.providerId && teamKey(linked.away) !== teamKey(away.name)))) return invalid(id);
      const sameTeams = saved.filter((x) => x.home_id === home.providerId && x.away_id === away.providerId);
      const samePair = rows.filter((r) => !r.replaced_by && r.home_team_id === f.home_team_id && r.away_team_id === f.away_team_id);
      // Một cặp sân nhà/sân khách duy nhất trong giải vòng tròn vẫn là cùng trận nếu giờ đá đã dời.
      const rescheduled = coveredCompetition(key)?.type === 'league' && sameTeams.length === 1 &&
        !sameTeams[0].linked && samePair.length === 1 ? sameTeams[0] : undefined;
      const anchor = linked ?? (choices.length === 1 && fixtureCounts.get(match) === 1 ? choices[0] : rescheduled);
      // Trận chưa ghép nhưng cùng cặp đội và gần giờ cũ cần được kiểm tra, tránh tạo hai hàng trong lịch.
      if (!anchor && sameTeams.some((x) => Math.abs(x.kickoff.getTime() - kickoff) <= 24 * 3600_000)) {
        log.warn('bsd', `Bỏ qua ghép trận ${id} vì có lịch cùng cặp đội chưa đối chiếu được`);
        return invalid(id);
      }
      return [{ providerId: anchor?.provider_id ?? `bsd:${id}`, competitionProviderId: key, seasonYear: season.year,
        kickoffAt: new Date(kickoff).toISOString(), round: string(f.round_label) ?? string(f.round_name) ?? (f.round_number ? String(f.round_number) : null),
        home: anchor ? { ...home, providerId: anchor.home_id } : home,
        away: anchor ? { ...away, providerId: anchor.away_id } : away,
        ...state, venueName: null, venueCity: null, referee: null,
        bsdLink: { id, homeId, awayId, replacesId: linked?.linked && linked.linked !== id ? linked.linked : undefined } }];
    });
  }

  async listFixtures(key: string, year: number) {
    return this.usingPitchSchedule ? this.pitch.listFixtures(key, year) : this.seasons.get(`${key}:${year}`)?.fixtures ?? [];
  }

  async listTeams(key: string, year: number) {
    return [...new Map((await this.listFixtures(key, year)).flatMap((f) => [f.home, f.away]).map((t) => [t.providerId, t])).values()];
  }

  private async getSeasons(leagueId: number, revalidate = false): Promise<Season[]> {
    const cached = this.seasonCatalog.get(leagueId);
    if (cached && cached.expires > Date.now()) return cached.items;
    const pending = this.pendingSeasons.get(leagueId);
    if (pending) return pending;
    const request = this.http.get<{ league_id: number; seasons: Season[] }>(`/leagues/${leagueId}/seasons/`, {}, revalidate).then(({ data, stale }) => {
      if (stale || data?.league_id !== leagueId || !Array.isArray(data?.seasons)) {
        throw new SourceHttpError(503, `INVALID_SEASON_LIST_${leagueId}_${stale ? 'STALE' : `${data?.league_id}_${Array.isArray(data?.seasons)}`}`, 'bsd');
      }
      this.seasonCatalog.set(leagueId, { items: data.seasons, expires: Date.now() + 3600_000 });
      return data.seasons;
    }).finally(() => this.pendingSeasons.delete(leagueId));
    this.pendingSeasons.set(leagueId, request);
    return request;
  }

  private async sourceSeason(key: string, year: number) {
    const league = coveredCompetition(key);
    if (!league || !config.bsd.key) return null;
    const cached = this.seasons.get(`${key}:${year}`);
    const season = cached?.season ?? (await this.getSeasons(league.bsdId)).find((s) => s.year === year);
    return season ? { leagueId: league.bsdId, season, fixtures: cached?.fixtures ?? [] } : null;
  }

  private async seasonTeams(fixtures: NFixture[], rows: { team_id: number; team_name?: string }[]) {
    const teams = new Map(fixtures.flatMap((f) => [[f.bsdLink!.homeId, f.home], [f.bsdLink!.awayId, f.away]] as const));
    const missing = new Map<string, string>();
    for (const row of rows) if (bsdId(row.team_id) && string(row.team_name) && !teams.has(String(row.team_id))) {
      missing.set(String(row.team_id), row.team_name!);
    }
    if (missing.size) for (const [id, team] of await resolveBsdTeamNames(missing)) teams.set(id, team);
    return teams;
  }

  async getStandings(key: string, year: number): Promise<NStandingRow[] | null> {
    const source = await this.sourceSeason(key, year);
    if (!source) return null;
    const table = await this.optional<{ league_id: number; season: Season; standings?: TableRow[]; groups?: Record<string, TableRow[]> | TableGroup[] }>(
      `/leagues/${source.leagueId}/standings/`, { season_id: String(source.season.id) });
    if (!table || table.league_id !== source.leagueId || table.season?.id !== source.season.id) return null;
    const groups: [string, TableRow[]][] = Array.isArray(table.groups)
      ? table.groups.map((group) => [group.name ?? group.group ?? group.group_name ?? '', group.standings ?? group.rows ?? []])
      : Object.entries(table.groups ?? {});
    if (!groups.some(([, items]) => items.length)) groups.push(['', table.standings ?? []]);
    const teams = await this.seasonTeams(source.fixtures, groups.flatMap(([, items]) => items));
    const rows: NStandingRow[] = [];
    for (const [group, values] of groups) {
      for (const item of values) {
        const team = teams.get(String(item.team_id));
        if (!team || ![item.position, item.played, item.won, item.drawn, item.lost, item.gf, item.ga, item.pts].every(Number.isInteger)) return null;
        rows.push({ team, group, rank: item.position, played: item.played, win: item.won, draw: item.drawn, lose: item.lost,
          goalsFor: item.gf, goalsAgainst: item.ga, points: item.pts, form: string(item.form), live: item.live === true });
      }
    }
    return rows.length ? rows : null;
  }

  async getSeasonLeaders(key: string, year: number): Promise<NSeasonLeader[] | null> {
    const source = await this.sourceSeason(key, year);
    if (!source) return null;
    const rows: NSeasonLeader[] = [];
    for (const [stat, category] of [['scorers', 'goals'], ['assists', 'assists']] as const) {
      const data = await this.optional<{ league_id: number; season: Season; leaders?: Leader[] }>(`/leagues/${source.leagueId}/top/${stat}/`,
        { season_id: String(source.season.id), limit: '5' });
      if (data?.league_id !== source.leagueId || data.season?.id !== source.season.id || !Array.isArray(data.leaders)) continue;
      const teams = await this.seasonTeams(source.fixtures, data.leaders);
      for (const item of data.leaders ?? []) {
        const team = teams.get(String(item.team_id));
        if (!team || !bsdId(item.player_id) || !string(item.player_name) || !(item.rank > 0 && item.rank <= 5 && item.value > 0)) continue;
        const player = { id: item.player_id, name: item.player_name, position: item.position };
        const identities = await resolveBsdPlayers(team.providerId, [player]);
        const id = identities.get(String(item.player_id));
        if (id) rows.push({ category, rank: item.rank, player: playerProfile(player, id), team, value: item.value, matches: item.matches });
      }
    }
    return rows.length ? rows : null;
  }

  private async optional<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
    if (!config.bsd.key) return null;
    try { return await this.http.optional<T>(path, [404], params); }
    catch (error) {
      if (!(error instanceof SourceHttpError)) throw error;
      return null;
    }
  }

  private async squad(id: string) {
    const cached = this.squads.get(id);
    if (cached && cached.expires > Date.now()) return cached.players;
    const data = await this.optional<{ team_id: number; players: BsdPlayer[] }>(`/teams/${id}/squad/`);
    if (!data || String(data.team_id) !== id || !Array.isArray(data.players)) return [];
    this.squads.set(id, { players: data.players, expires: Date.now() + 6 * 3600_000 });
    return data.players;
  }

  async getSquad(teamProviderId: string) {
    const [link] = await query<{ source_id: string }>('SELECT source_id FROM bsd_team_links WHERE provider_id=$1', [teamProviderId]);
    if (!link) return null;
    const players = await this.squad(link.source_id);
    const identities = await resolveBsdPlayers(teamProviderId, players);
    return players.flatMap((p) => { const id = identities.get(String(p.id)); return id ? [playerProfile(p, id)] : []; });
  }

  async getPlayerProfile(playerProviderId: string) {
    const id = await this.playerSourceId(playerProviderId);
    const p = id ? await this.optional<BsdPlayer>(`/players/${encodeURIComponent(id)}/`) : null;
    if (!p || String(p.id) !== id) return this.pitch.configured && playerProviderId.startsWith('p_') ? this.pitch.getPlayerProfile(playerProviderId) : null;
    const { number, position, nationality, photoUrl } = playerProfile(p, playerProviderId);
    // Hồ sơ đã có ảnh từ nguồn cũ giữ ảnh đó, các hồ sơ mới dùng ảnh BSD.
    return { number, position, nationality, photoUrl: photoUrl ?? null };
  }

  async playerSourceId(playerProviderId: string) {
    if (!this.configured) return null;
    const [link] = await query<{ source_id: string }>('SELECT source_id FROM bsd_player_links WHERE provider_id=$1', [playerProviderId]);
    return link?.source_id ?? /^bsd:([1-9]\d*)$/.exec(playerProviderId)?.[1] ?? null;
  }

  async getPlayerDossier(playerProviderId: string) {
    const id = await this.playerSourceId(playerProviderId);
    const [bio, career, transfers, values, nationalRecord] = id ? await Promise.all([
      this.playerSection(() => bsdPlayerBio(this.http, id)), this.playerSection(() => bsdPlayerCareer(this.http, id)),
      this.playerSection(() => bsdPlayerTransfers(this.http, id)), this.playerSection(() => bsdPlayerValues(this.http, id)),
      this.playerSection(() => bsdPlayerNationalRecord(this.http, id)),
    ]) : [null, null, null, null, null] as const;
    const pitch = !bio && this.pitch.configured && playerProviderId.startsWith('p_')
      ? await this.playerSection(() => this.pitch.getPlayerProfile(playerProviderId)) : null;
    const clubs = new Map<number, ReturnType<typeof playerClub>>();
    const teamIds = [...new Set((career ?? []).flatMap((r) => r.team_id ? [r.team_id] : []))];
    for (const t of transfers ?? []) {
      for (const club of [t.from, t.to]) {
        if (club?.sourceId) clubs.set(Number(club.sourceId), club);
      }
    }
    if (teamIds.length) {
      const rows = await query<{ source_id: string; name: string; logo_url: string | null }>(`SELECT l.source_id,t.name,t.logo_url
        FROM bsd_team_links l JOIN teams t ON t.provider='pitchapi' AND t.provider_id=l.provider_id WHERE l.source_id=ANY($1::text[])`,
      [teamIds.map(String)]);
      for (const row of rows) clubs.set(Number(row.source_id), { sourceId: row.source_id, name: row.name,
        logoUrl: row.logo_url ?? bsdImage('team', row.source_id) });
    }
    const leagues = new Map<number, string>();
    const seasons = new Map<number, number>();
    const leagueIds = [...new Set((career ?? []).flatMap((r) => r.league_id ? [r.league_id] : []))];
    for (const league of Object.values(coveredCompetitions)) leagues.set(league.bsdId, league.name);
    const enrich = Promise.all([
      ...leagueIds.slice(0, 6).map(async (leagueId) => {
        const [catalog, title] = await Promise.all([
          this.playerSection(() => this.getSeasons(leagueId)),
          leagues.has(leagueId) ? null : this.playerSection(() => this.http.optional<{ id: number; name: string }>(`/leagues/${leagueId}/`)),
        ]);
        for (const s of catalog ?? []) seasons.set(s.id, s.year);
        if (title?.id === leagueId && string(title.name)) leagues.set(leagueId, title.name);
      }),
      ...teamIds.filter((id) => !clubs.has(id)).slice(0, 5).map(async (id) => {
        const club = await this.playerSection(() => this.http.optional<{ id: number; name: string }>(`/teams/${id}/`));
        if (club?.id === id) clubs.set(id, playerClub(id, club.name));
      }),
    ]);
    await enrich;
    return { source: bio || career || transfers || values || nationalRecord ? BSD_LABEL : pitch ? 'PitchAPI' : null,
      bio, pitch, currentValueEur: values?.currentValueEur ?? bio?.currentValueEur ?? null, nationalRecord,
      complete: [bio, career, transfers, values].every((section) => section !== null),
      transfers: transfers ?? [], values: values?.history ?? [],
      career: (career ?? []).map((r) => ({ seasonId: r.season_id, year: seasons.get(r.season_id) ?? null,
        competition: r.league_id ? leagues.get(r.league_id) ?? null : null,
        club: r.team_id ? clubs.get(r.team_id) ?? playerClub(r.team_id, `CLB #${r.team_id}`) : null,
        matches: numeric(r.matches), minutes: numeric(r.minutes), goals: numeric(r.goals), assists: numeric(r.assists), rating: numeric(r.avg_rating) })) };
  }

  async getPlayerMatchLog(playerProviderId: string, offset: number) {
    const id = await this.playerSourceId(playerProviderId);
    return id ? this.playerSection(() => bsdPlayerMatchStats(this.http, id, offset, 8)) : null;
  }

  async getPlayerMatchEvent(id: string) {
    const key = `bsd:event:player-log:${id}`;
    const saved = await cache.getJson<NonNullable<Awaited<ReturnType<typeof bsdPlayerEvent>>>>(key);
    if (saved) return saved;
    const detail = await this.playerSection(() => bsdPlayerEvent(this.http, id));
    if (detail) await cache.setJson(key, detail, 600);
    return detail;
  }

  private async playerSection<T>(load: () => Promise<T>) {
    try { return await load(); }
    catch (error) {
      if (!(error instanceof SourceHttpError)) throw error;
      return null;
    }
  }

  async getMeetings(providerId: string, cutoff: Date) {
    type Meeting = { event_id: number | null; date: string; home_team_id: number; away_team_id: number; home_score: number | null; away_score: number | null };
    const link = this.configured ? await fixtureLink(providerId) : null;
    const result = link ? await this.optional<{ recent_matches: Meeting[] }>(`/events/${encodeURIComponent(link.id)}/h2h/`) : null;
    if (link && Array.isArray(result?.recent_matches)) {
      const matches = result.recent_matches.flatMap((row): NMeeting[] => {
        const home = bsdId(row.home_team_id), away = bsdId(row.away_team_id);
        const normal = home === link.homeId && away === link.awayId;
        const reverse = home === link.awayId && away === link.homeId;
        const kickoff = Date.parse(row.date);
        if ((!normal && !reverse) || !Number.isFinite(kickoff) || kickoff >= cutoff.getTime() ||
          String(row.event_id) === link.id || row.home_score == null || row.away_score == null ||
          !Number.isInteger(row.home_score) || !Number.isInteger(row.away_score)) return [];
        return [{ sourceId: bsdId(row.event_id), kickoffAt: row.date, homeIsCurrentHome: normal, homeGoals: row.home_score, awayGoals: row.away_score }];
      });
      if (matches.length) return { source: BSD_LABEL, matches };
    }
    const pitchId = this.pitch.configured && (providerId.startsWith('m_') ? providerId : (await fixtureLink(providerId, 'pitchapi'))?.id);
    if (!pitchId) return null;
    const matches = await this.pitch.getMeetings(pitchId).catch((error) => {
      if (!(error instanceof SourceHttpError)) throw error;
      return null;
    });
    return matches ? { source: 'PitchAPI', matches: matches.filter((row) => Date.parse(row.kickoffAt) < cutoff.getTime()) } : null;
  }

  private async loadLineups(id: string) {
    const cached = this.lineups.get(id);
    if (cached && cached.expires > Date.now()) return cached.value;
    const result = await this.optional<BsdLineups>(`/events/${id}/lineups/`);
    if (result && String(result.event_id) === id) {
      this.lineups.set(id, { value: result, expires: Date.now() + 60_000 });
      return result;
    }
    return null;
  }

  async getFixtureAbsences(providerId: string): Promise<NFixtureAbsence[] | null> {
    const link = await fixtureLink(providerId);
    const [row] = await this.pitch.storedFixtures([providerId]);
    if (!link || !row) return null;
    const doc = await this.loadLineups(link.id);
    if (!doc?.unavailable_players) return null;
    const items: NFixtureAbsence[] = [];
    for (const side of ['home', 'away'] as const) {
      const list = doc.unavailable_players[side] ?? [];
      const teamProviderId = side === 'home' ? row.home_id : row.away_id;
      const identities = await resolveBsdPlayers(teamProviderId, list);
      for (const p of list) {
        if (!string(p.name)) continue;
        items.push({ ...playerProfile(p, ''), teamProviderId, playerProviderId: identities.get(String(p.id)) ?? null,
          reason: string(p.reason) ?? string(p.status), questionable: p.status === 'doubtful' });
      }
    }
    return items;
  }

  async getPrediction(providerId: string) {
    const link = await fixtureLink(providerId);
    if (!link) return null;
    const doc = await this.optional<{ event: { id: number }; markets: { match_result: { prob_home: number; prob_draw: number; prob_away: number } } }>(`/events/${link.id}/prediction/`);
    if (String(doc?.event?.id) !== link.id) return null;
    const result = doc?.markets?.match_result;
    if (!result || ![result.prob_home, result.prob_draw, result.prob_away].every((p) => Number.isFinite(p) && p >= 0 && p <= 100)) return null;
    return { percentHome: result.prob_home, percentDraw: result.prob_draw, percentAway: result.prob_away,
      advice: null, winnerName: null, winnerComment: null };
  }

  private async detail(row: BsdMatch, fixture: NFixture, link: FixtureLink): Promise<NFixtureDetail | null> {
    if (String(row.id) !== link.id || String(row.home_team_id) !== link.homeId || String(row.away_team_id) !== link.awayId) return null;
    const state = bsdMatchState(row), kickoff = Date.parse(row.event_date);
    if (!state || !Number.isFinite(kickoff)) return null;
    const match: NFixture = { ...fixture, ...state, htHome: state.htHome ?? fixture.htHome, htAway: state.htAway ?? fixture.htAway,
      kickoffAt: new Date(kickoff).toISOString(), round: string(row.round_label) ?? fixture.round };
    if (!this.isNewEnough(fixture, match)) return null;
    const group = statusGroupOf(match.statusCode);
    const played = group === 'live' || group === 'finished';
    const liveState = [match.statusCode, match.homeGoals, match.awayGoals].join(':');
    const cached = this.liveDetails.get(link.id);
    if (group === 'live' && cached?.state === liveState && cached.expires > Date.now()) {
      return { fixture: match, events: null, stats: null, lineups: null, source: 'bsd' };
    }
    const path = `/events/${link.id}`;
    const [doc, incidents, box, playerDoc] = await Promise.all([
      this.loadLineups(link.id),
      played ? this.optional<{ event_id: number; incidents: Parameters<typeof bsdEvents>[0] }>(`${path}/incidents/`) : null,
      played ? this.optional<BsdBox & { event_id: number }>(`${path}/stats/`) : null,
      played ? this.optional<{ event_id: number; player_stats: BsdPlayerStat[] }>(`${path}/player-stats/`) : null,
    ]);
    const names = new Map<string, BsdPlayer>(), identities = new Map<string, string>();
    for (const side of ['home', 'away'] as const) {
      const sheet = doc?.lineup_status === 'confirmed' ? doc.lineups?.[side] : null;
      const teamId = side === 'home' ? link.homeId : link.awayId;
      const lineupPlayers = sheet && String(sheet.team_id) === teamId ? [...(sheet.players ?? []), ...(sheet.substitutes ?? [])] : [];
      const references = new Map(lineupPlayers.filter((p) => bsdId(p.id)).map((p) => [String(p.id), p]));
      const stats = String(playerDoc?.event_id) === link.id ? playerDoc?.player_stats ?? [] : [];
      const unknown = stats.filter((p) => String(p.team_id) === teamId && Number(p.minutes_played) > 0 && !references.has(String(p.player_id)));
      if (unknown.length) {
        const wanted = new Set(unknown.map((p) => String(p.player_id)));
        for (const p of await this.squad(teamId)) if (wanted.has(String(p.id))) references.set(String(p.id), p);
      }
      for (const [id, player] of references) names.set(id, player);
      for (const [id, canonical] of await resolveBsdPlayers(fixture[side].providerId, [...references.values()])) identities.set(id, canonical);
    }
    const lineups = bsdLineups(doc, row, match, identities);
    const events = String(incidents?.event_id) === link.id ? bsdEvents(incidents?.incidents, match, row, identities) : null;
    const statsBox = String(box?.event_id) === link.id ? box : null;
    const players = String(playerDoc?.event_id) === link.id ? bsdPlayers(playerDoc?.player_stats, row, match, names, identities, lineups) : null;
    let visual: NFixtureDetail | null = null;
    if (this.pitch.configured && ((!lineups && !played) || (played && (!cached || cached.expires <= Date.now() || group === 'finished')))) {
      try { visual = await this.pitchDetail(match, true); }
      catch (error) { if (!(error instanceof SourceHttpError)) throw error; }
    }
    const shots = visual?.shots?.length ? visual.shots : bsdShots(statsBox, match, names, identities);
    const heatmapDoc = group === 'finished' && !visual?.heatmaps?.length
      ? await this.optional<{ event_id: number; heatmaps: BsdHeatmap[] }>(`${path}/heatmaps/`) : null;
    const heatmaps = visual?.heatmaps?.length ? visual.heatmaps : String(heatmapDoc?.event_id) === link.id
      ? bsdHeatmaps(heatmapDoc?.heatmaps ?? [], row, match, names, identities) : null;
    const visualLineups = visual?.lineups ?? [];
    const combinedLineups = (lineups ?? []).map((l) => {
      const other = visualLineups.find((v) => v.teamProviderId === l.teamProviderId && v.formation === l.formation);
      if (!other) return l;
      return { ...l, startXI: l.startXI.map((p) => {
        const grid = other.startXI.find((q) => q.providerId === p.providerId)?.grid;
        return grid ? { ...p, grid } : p;
      }) };
    });
    for (const l of visualLineups) if (!combinedLineups.some((x) => x.teamProviderId === l.teamProviderId)) combinedLineups.push(l);
    if (group === 'live' && (events || statsBox || players)) this.liveDetails.set(link.id, { state: liveState, expires: Date.now() + 120_000 });
    else if (group !== 'live') this.liveDetails.delete(link.id);
    return { fixture: match, events, stats: bsdStats(statsBox), lineups: combinedLineups.length ? combinedLineups : null, players,
      source: 'bsd', coordinatesSource: visual?.shots?.length || visual?.heatmaps?.length
        ? (shots && !visual.shots?.length) || (heatmaps && !visual.heatmaps?.length) ? `PitchAPI · ${BSD_LABEL}` : 'PitchAPI' : BSD_LABEL,
      shots, heatmaps,
      formatVersion: group === 'finished' && players?.length ? PITCHAPI_DETAIL_VERSION : undefined };
  }

  async getFixtureDetails(ids: string[]): Promise<NFixtureDetail[]> {
    const originals = await this.pitch.readFixtures(ids);
    const active = originals.some((f) => statusGroupOf(f.statusCode) === 'live' ||
      (statusGroupOf(f.statusCode) === 'scheduled' && Date.parse(f.kickoffAt) <= Date.now()));
    const live = active && config.bsd.key ? await this.optional<{ events: BsdMatch[] }>('/events/live/') : null;
    const events = new Map((live?.events ?? []).map((f) => [String(f.id), f]));
    const out: NFixtureDetail[] = [];
    let fallbackFailure: SourceHttpError | null = null;
    for (const fixture of originals) {
      const link = config.bsd.key ? await fixtureLink(fixture.providerId) : null;
      const row = link ? events.get(link.id) ?? await this.optional<BsdMatch>(`/events/${link.id}/`) : null;
      let detail = row && link ? await this.detail(row, fixture, link) : null;
      if (detail && !this.isNewEnough(fixture, detail.fixture)) detail = null;
      if (!detail && this.pitch.configured) {
        try {
          const result = await this.pitchDetail(fixture, false);
          if (result && this.isNewEnough(fixture, result.fixture)) {
            // Sau khi ghép BSD, giữ diễn biến BSD khi dự phòng để tránh hủy hoặc báo lại sự kiện cũ.
            detail = { ...result, fixture: { ...result.fixture, round: fixture.round ?? result.fixture.round,
              htHome: result.fixture.htHome ?? fixture.htHome, htAway: result.fixture.htAway ?? fixture.htAway,
              ftHome: result.fixture.ftHome ?? fixture.ftHome, ftAway: result.fixture.ftAway ?? fixture.ftAway },
              events: link ? null : result.events, players: link ? null : result.players,
              lineups: link ? null : result.lineups, ratingSource: 'PitchAPI', coordinatesSource: 'PitchAPI' };
          }
        } catch (error) {
          if (!(error instanceof SourceHttpError)) throw error;
          fallbackFailure = error;
        }
      }
      if (detail) out.push(detail);
    }
    if (!out.length && fallbackFailure) throw fallbackFailure;
    return out;
  }

  private async pitchDetail(fixture: NFixture, visualOnly: boolean) {
    if (fixture.providerId.startsWith('m_')) return this.pitch.pitchDetail(fixture, visualOnly);
    let link = await fixtureLink(fixture.providerId, 'pitchapi');
    if (!link) {
      const key = matchKey(fixture.kickoffAt, fixture.home.name, fixture.away.name);
      const match = await this.pitch.matchingFixture(fixture.competitionProviderId, fixture.seasonYear,
        (f) => matchKey(f.kickoffAt, f.home.name, f.away.name) === key);
      if (!match) return null;
      await saveFixtureLink(fixture.providerId, { id: match.providerId, homeId: match.home.providerId, awayId: match.away.providerId }, 'pitchapi');
      link = await fixtureLink(fixture.providerId, 'pitchapi');
    }
    if (!link) return null;
    const data = await this.pitch.pitchDetail({ ...fixture, providerId: link.id,
      home: { ...fixture.home, providerId: link.homeId }, away: { ...fixture.away, providerId: link.awayId } }, visualOnly);
    const mapTeam = (id: string) => id === link.homeId ? fixture.home.providerId : fixture.away.providerId;
    return { ...data, fixture: { ...data.fixture, providerId: fixture.providerId, home: fixture.home, away: fixture.away },
      // Không chuyển ID cầu thủ từ nguồn phụ vào trận BSD nếu chưa có liên kết cầu thủ.
      events: null, players: null, lineups: null,
      shots: data.shots?.map((s) => ({ ...s, teamProviderId: mapTeam(s.teamProviderId), playerProviderId: null })),
      heatmaps: data.heatmaps?.map((m) => ({ ...m, teamProviderId: mapTeam(m.teamProviderId), playerProviderId: null })) };
  }

  private isNewEnough(original: NFixture, update: NFixture) {
    const before = statusGroupOf(original.statusCode), after = statusGroupOf(update.statusCode);
    if (before === 'finished' && after !== 'finished') return false;
    if (before === 'live' && (after === 'scheduled' || (after === 'live' && original.elapsed !== null &&
        update.elapsed !== null && update.elapsed < original.elapsed))) return false;
    return true;
  }
}
