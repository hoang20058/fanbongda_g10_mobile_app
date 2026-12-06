import { config } from '../config.js';
import { query } from '../db/pool.js';
import { log } from '../util/log.js';
import { coveredCompetitions } from './coveredCompetitions.js';
import { emptyPlayerStats, eventKind, httpsImage, keyOf, modernStats, modernTeam, numeric, string } from './modernMapping.js';
import { ProviderHttp, SourceHttpError } from './providerHttp.js';
import { PITCHAPI_DETAIL_VERSION, ProviderError, statusGroupOf } from './types.js';
import type { NCompetition, NEvent, NFixture, NFixtureDetail, NLineup, NMeeting, NPlayerHeatmap, NPlayerMatchStat, NShot } from './types.js';

type Json = Record<string, any>;
type Stat = { key: string; value?: unknown; total?: unknown };
type Team = { id: string; name: string; image_url?: string };
type Match = { id: string; time_utc?: string | null; status?: string | null; home_team: Team; away_team: Team;
  score_home?: number | null; score_away?: number | null; round_name?: string | null; stadium?: string | null; referee?: string | null;
  has_playoff?: boolean };
type League = { id: string; image_url?: string; season: string };

const statsFrom = (rows: Json[]) => modernStats(rows.map((item) => ({ key: String(item.key ?? item.title ?? ''), home: item.home, away: item.away })));
const pitchStatus: Record<string, string> = {
  not_started: 'NS', scheduled: 'NS', started: 'LIVE', live: 'LIVE', finished: 'FT',
  postponed: 'PST', cancelled: 'CANC', canceled: 'CANC', suspended: 'SUSP',
  '1H': '1H', '2H': '2H', HT: 'HT', ET: 'ET', BT: 'BT', P: 'P', FT: 'FT', AET: 'AET', PEN: 'PEN',
};

function normalizeFixture(row: Match, leagueId: string, year: number): NFixture | null {
  const time = Date.parse(row.time_utc ?? '');
  const status = row.status ? pitchStatus[row.status] : undefined;
  if (!row.id || !row.home_team?.id || !row.away_team?.id || !Number.isFinite(time) || !status) return null;
  return {
    providerId: row.id, competitionProviderId: leagueId, seasonYear: year, kickoffAt: new Date(time).toISOString(),
    statusCode: status, elapsed: null, elapsedExtra: null, home: modernTeam(row.home_team), away: modernTeam(row.away_team),
    round: row.round_name ?? null, homeGoals: numeric(row.score_home), awayGoals: numeric(row.score_away),
    htHome: null, htAway: null,
    // League playoff có thể gồm hiệp phụ hoặc luân lưu. Không dùng tỉ số tổng để chấm dự đoán 90 phút.
    ftHome: status === 'FT' && row.has_playoff === false ? numeric(row.score_home) : null,
    ftAway: status === 'FT' && row.has_playoff === false ? numeric(row.score_away) : null,
    venueName: row.stadium ?? null, venueCity: null, referee: row.referee ?? null,
  };
}

function eventsFrom(rows: Json[], live: boolean, fixture: NFixture): NEvent[] {
  const output: NEvent[] = [];
  for (const row of rows) {
    const raw = string(live ? row.type : row.event_type);
    if (!raw || ['P', 'penalties', 'PenaltyShootout'].includes(row.period)) continue;
    const kind = eventKind(raw, row.is_own_goal, row.is_penalty);
    const minute = numeric(row.minute);
    if (!kind || minute === null || ![fixture.home.providerId, fixture.away.providerId].includes(row.team_id)) continue;
    const incoming = live ? row.player_in : row.sub_in_player;
    const outgoing = live ? row.player_out : row.player;
    const subject = kind.type === 'SUBST' ? incoming ?? row.player : row.player;
    const companion = kind.type === 'SUBST' ? incoming ? outgoing : null : row.assist;
    output.push({
      ...kind, detail: kind.type === 'SUBST' && incoming && outgoing ? 'SUBST_IN_OUT' : kind.detail,
      providerEventId: null, detailRaw: string(row.detail) ?? raw, comment: null, minute,
      extraMinute: numeric(live ? row.added : row.minute_added), teamProviderId: row.team_id,
      playerProviderId: string(subject?.player_id ?? subject?.id), playerName: string(subject?.name), assistName: string(companion?.name),
    });
  }
  return output;
}

function lineupFrom(doc: Json | null, fixture: NFixture): NLineup[] | null {
  if (!doc) return null;
  const out: NLineup[] = [];
  for (const side of ['home', 'away'] as const) {
    const row = doc[side];
    if (row?.confirmed !== true || !Array.isArray(row.starters) || !row.starters.length) continue;
    const starters: Json[] = row.starters;
    const formation = string(row.formation);
    const slots = lineupSlots(starters, formation);
    const map = (p: Json, sub: boolean) => ({
      providerId: string(p.player_id), name: string(p.name) ?? 'Chưa rõ', number: numeric(p.shirt_number),
      position: sub ? playerPositions[p.position_id] ?? null : slots.get(p)?.position ?? (p.position_id === 11 ? 'G' : null),
      grid: slots.get(p)?.grid ?? null, photoUrl: httpsImage(p.image_url),
    });
    out.push({ teamProviderId: fixture[side].providerId, formation, coach: string(row.coach?.name ?? row.coach),
      startXI: starters.filter((p) => string(p.player_id) && string(p.name)).map((p) => map(p, false)),
      substitutes: (Array.isArray(row.subs) ? row.subs : []).filter((p: Json) => string(p.player_id) && string(p.name)).map((p: Json) => map(p, true)) });
  }
  return out.length ? out : null;
}

const playerPositions = ['G', 'D', 'M', 'F'];

function lineupSlots(starters: Json[], formation: string | null) {
  const slots = new Map<Json, { position: string; grid: string }>();
  const rowsByX = new Map<number, { player: Json; y: number }[]>();
  for (const player of starters) {
    const x = numeric(player.pitch_x), y = numeric(player.pitch_y);
    if (x === null || y === null || x < 0 || x > 1 || y < 0 || y > 1) return slots;
    const row = rowsByX.get(x) ?? [];
    row.push({ player, y });
    rowsByX.set(x, row);
  }
  const rows = [...rowsByX.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);
  if (rows.length < 2 || rows.length > 6) return slots;
  const first = rows[0], last = rows[rows.length - 1];
  const firstIsKeeper = first.length === 1 && first[0].player.position_id === 11;
  const lastIsKeeper = last.length === 1 && last[0].player.position_id === 11;
  if (lastIsKeeper && !firstIsKeeper) rows.reverse();
  else if (!firstIsKeeper) {
    const shape = formation ? `1-${formation}` : null;
    const forward = rows.map((r) => r.length).join('-') === shape;
    const backward = [...rows].reverse().map((r) => r.length).join('-') === shape;
    if ((backward && !forward) || (!forward && last.length === 1 && first.length !== 1)) rows.reverse();
    else if (first.length !== 1 || (!forward && last.length === 1)) return slots;
  }
  rows.forEach((row, index) => {
    const position = index === 0 ? 'G' : index === 1 ? 'D' : index === rows.length - 1 ? 'F' : 'M';
    row.sort((a, b) => a.y - b.y).forEach(({ player }, column) => slots.set(player, { position, grid: `${index + 1}:${column + 1}` }));
  });
  return slots;
}

function flattenStats(value: unknown): Stat[] {
  if (Array.isArray(value)) return value.flatMap(flattenStats);
  if (!value || typeof value !== 'object') return [];
  if ('key' in value && typeof value.key === 'string') {
    const stat = 'stat' in value && value.stat && typeof value.stat === 'object' ? value.stat : value;
    if ('value' in stat) return [{ key: value.key, value: stat.value, total: 'total' in stat ? stat.total : undefined }];
  }
  return Object.values(value).flatMap(flattenStats);
}

function playersFrom(rows: Json[], lineups: NLineup[] | null): NPlayerMatchStat[] | null {
  const players: NPlayerMatchStat[] = [];
  for (const row of rows) {
    const ref = row.player ?? row;
    const id = string(ref.id ?? ref.player_id);
    const name = string(ref.name);
    if (!id || !name || !string(row.team_id)) continue;
    const lineup = lineups?.find((l) => l.teamProviderId === row.team_id);
    const starter = lineup?.startXI.find((p) => p.providerId === id);
    const sub = lineup?.substitutes.find((p) => p.providerId === id);
    const values = new Map(flattenStats(row.stats).map((v) => [keyOf(v.key), v]));
    const value = (key: string) => numeric(values.get(key)?.value);
    const minutes = value('minutesplayed') ?? value('minutes');
    const rating = value('ratingtitle') ?? value('rating') ?? value('fotmobrating');
    if ((minutes === null || minutes <= 0) && rating === null) continue;
    players.push({
      ...emptyPlayerStats(row.team_id, id, name), minutes, number: starter?.number ?? sub?.number ?? numeric(row.shirt_number),
      position: starter?.position ?? sub?.position ?? (row.player ? playerPositions[ref.position_id] ?? null : null),
      substitute: starter ? false : sub ? true : null,
      photoUrl: httpsImage(ref.image_url), rating,
      goals: value('goals'), assists: value('assists'), shotsTotal: value('totalshots'), shotsOn: value('shotsontarget'),
      passesTotal: numeric(values.get('accuratepasses')?.total), passesKey: value('keypasses'),
      tackles: value('tackles'), saves: value('saves'), yellow: value('yellowcards'), red: value('redcards'),
    });
  }
  return players.length ? players : null;
}

function shotsFrom(doc: Json | null, fixture: NFixture): NShot[] | null {
  if (!doc || !Array.isArray(doc.periods)) return null;
  const whole = doc.periods.find((p: Json) => ['all', 'fulltime', 'fullmatch'].includes(keyOf(String(p.period))));
  const periods: Json[] = whole ? [whole] : doc.periods;
  const unique = new Map<string, NShot>();
  for (const period of periods) for (const row of Array.isArray(period.shots) ? period.shots : []) {
    const x = numeric(row.x), y = numeric(row.y), minute = numeric(row.minute);
    if (!row.id || ![fixture.home.providerId, fixture.away.providerId].includes(row.team_id) ||
        x === null || y === null || minute === null || x < 0 || x > 105 || y < 0 || y > 68 ||
        ['penaltyshootout', 'shootout'].includes(keyOf(String(row.situation)))) continue;
    const type = keyOf(String(row.event_type));
    const outcome = type === 'goal' ? 'goal' : row.is_blocked ? 'blocked' : type === 'attemptsaved' ? 'saved'
      : ['miss', 'post'].includes(type) ? 'off_target' : null;
    if (!outcome) continue;
    const situation = keyOf(String(row.situation));
    unique.set(row.id, { teamProviderId: row.team_id, playerProviderId: string(row.player?.id), playerName: string(row.player?.name),
      minute, extraMinute: numeric(row.minute_added), x: x * 100 / 105, y: y * 100 / 68, outcome,
      situation: situation === 'penalty' ? 'penalty' : /corner|setpiece|freekick/.test(situation) ? 'set_piece' : 'open_play' });
  }
  return [...unique.values()];
}

function heatmapsFrom(doc: Json | null, fixture: NFixture): NPlayerHeatmap[] | null {
  if (!doc || doc.grid?.frame !== 'acting_ltr' || !Array.isArray(doc.players)) return null;
  const cols = numeric(doc.grid.length), rows = numeric(doc.grid.width);
  if (!cols || !rows || !Number.isInteger(cols) || !Number.isInteger(rows) || cols > 100 || rows > 100) return null;
  const out: NPlayerHeatmap[] = [];
  for (const p of doc.players) {
    const name = string(p.player?.name);
    if (!name || ![fixture.home.providerId, fixture.away.providerId].includes(p.team?.id) || !Array.isArray(p.cells)) continue;
    const cells = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
    for (const cell of p.cells) {
      if (!Array.isArray(cell)) continue;
      const [x, y, count] = cell;
      if ([x, y, count].every(Number.isInteger) && x >= 0 && x < cols && y >= 0 && y < rows && count >= 0) cells[y][x] = count;
    }
    const touches = cells.flat().reduce((sum, n) => sum + n, 0);
    if (touches > 0) out.push({ teamProviderId: p.team.id, playerProviderId: string(p.player?.id), playerName: name,
      cols, rows, cells });
  }
  return out;
}

type StoredFixture = {
  id: number; provider_id: string; league_id: string; year: number; kickoff_at: Date; status_code: string;
  round: string | null; home_id: string; away_id: string; home_name: string; away_name: string;
  home_logo: string | null; away_logo: string | null; home_goals: number | null; away_goals: number | null;
  elapsed: number | null; elapsed_extra: number | null; ht_home: number | null; ht_away: number | null;
  ft_home: number | null; ft_away: number | null; venue_name: string | null; venue_city: string | null; referee: string | null;
};

function storedFixture(row: StoredFixture): NFixture {
  return {
    providerId: row.provider_id, competitionProviderId: row.league_id, seasonYear: row.year,
    kickoffAt: row.kickoff_at.toISOString(), statusCode: row.status_code, round: row.round,
    home: modernTeam({ id: row.home_id, name: row.home_name, image_url: row.home_logo ?? undefined }),
    away: modernTeam({ id: row.away_id, name: row.away_name, image_url: row.away_logo ?? undefined }),
    elapsed: row.elapsed, elapsedExtra: row.elapsed_extra, homeGoals: row.home_goals, awayGoals: row.away_goals,
    htHome: row.ht_home, htAway: row.ht_away, ftHome: row.ft_home, ftAway: row.ft_away,
    venueName: row.venue_name, venueCity: row.venue_city, referee: row.referee,
  };
}

export class PitchApiProvider {
  private readonly http = new ProviderHttp('pitchapi', 'https://api.pitchapi.dev/v1', config.pitchApi.key, 1050);
  private readonly leagueDetails = new Map<string, { league: League; expires: number }>();
  private readonly schedules = new Map<string, { fixtures: NFixture[]; expires: number }>();
  private readonly competitions = new Map<string, NCompetition>();
  private refreshing?: Promise<void>;

  get configured() { return !!config.pitchApi.key; }
  get quotaRemaining() { return this.http.quotaRemaining; }
  async getPlayerProfile(id: string) {
    const row = await this.http.optional<{ id: string; shirt_number?: string; position_id?: number; country_code?: string; image_url?: string }>(
      `/players/${encodeURIComponent(id)}`, [404],
    ).catch((error: unknown) => {
      if (error instanceof SourceHttpError && error.status === 403 && error.code === 'PLAN_UPGRADE_REQUIRED') return null;
      throw error;
    });
    if (!row || row.id !== id) return null;
    return { number: numeric(row.shirt_number), position: playerPositions[row.position_id ?? -1] ?? null,
      nationality: string(row.country_code), photoUrl: httpsImage(row.image_url) };
  }

  async getMeetings(id: string) {
    type Meeting = { home: Team; away: Team; finished: boolean; time_utc: string | null; score_home: number | null; score_away: number | null };
    const result = await this.http.optional<{ match_id: string; home_team: Team; away_team: Team; recent_matches: Meeting[] }>(
      `/matches/${encodeURIComponent(id)}/h2h`);
    if (result?.match_id !== id || !result.home_team?.id || !result.away_team?.id || !Array.isArray(result.recent_matches)) return null;
    return result.recent_matches.flatMap((row): NMeeting[] => {
      const normal = row.home?.id === result.home_team.id && row.away?.id === result.away_team.id;
      const reverse = row.home?.id === result.away_team.id && row.away?.id === result.home_team.id;
      if ((!normal && !reverse) || !row.finished || !row.time_utc || !Number.isFinite(Date.parse(row.time_utc)) ||
        row.score_home == null || row.score_away == null || !Number.isInteger(row.score_home) || !Number.isInteger(row.score_away)) return [];
      return [{ sourceId: null, kickoffAt: row.time_utc, homeIsCurrentHome: normal, homeGoals: row.score_home, awayGoals: row.score_away }];
    });
  }

  private async refresh() {
    let failure: unknown;
    for (const [id, definition] of Object.entries(coveredCompetitions)) {
      const path = `/leagues/${id}`;
      try {
        let info = this.leagueDetails.get(id);
        if (!info || info.expires <= Date.now()) {
          const response = await this.http.get<League>(path);
          if (response.stale || response.data?.id !== id || !/^\d{4}(\/\d{4})?$/.test(response.data.season)) {
            throw new ProviderError(`PitchAPI chưa có mùa hiện tại hợp lệ cho ${definition.name}`);
          }
          info = { league: response.data, expires: Date.now() + 6 * 3600_000 };
          this.leagueDetails.set(id, info);
        }
        const { league } = info;
        const currentYear = Number(league.season.slice(0, 4));
        const previousLabel = league.season.includes('/') ? `${currentYear - 1}/${currentYear}` : String(currentYear - 1);
        const seasons: NCompetition['seasons'] = [];
        for (const [year, label] of [[currentYear, league.season], [currentYear - 1, previousLabel]] as const) {
          const current = year === currentYear;
          const key = `${id}:${year}`;
          let schedule = this.schedules.get(key);
          if (!schedule || schedule.expires <= Date.now()) {
            try {
              const { data, stale } = await this.http.get<{ matches: Match[] }>(`${path}/matches`, { season: label, status: 'all' });
              if (stale || !Array.isArray(data?.matches)) throw new SourceHttpError(503, 'STALE_OR_INVALID_SCHEDULE', 'pitchapi');
              const fixtures = data.matches.flatMap((row) => {
                const fixture = normalizeFixture(row, id, year);
                return fixture ? [fixture] : [];
              });
              if (fixtures.length) {
                schedule = { fixtures, expires: Date.now() + (current ? 20 * 60_000 : 24 * 3600_000) };
                this.schedules.set(key, schedule);
              }
            } catch (error) {
              failure = error;
              log.warn('pitchapi', `Chưa làm mới được lịch ${definition.name} ${label}`, (error as Error).message);
            }
          }
          if (!schedule) continue;
          const dates = schedule.fixtures.map((f) => f.kickoffAt.slice(0, 10)).sort();
          seasons.push({ year, label, current, startDate: dates[0] ?? null, endDate: dates.at(-1) ?? null });
        }
        if (seasons.length) this.competitions.set(id, { providerId: id, name: definition.name, country: definition.country,
          type: definition.type, logoUrl: httpsImage(league.image_url), hasStandings: true, seasons });
      } catch (error) {
        failure = error;
        log.warn('pitchapi', `Chưa làm mới được ${definition.name}`, (error as Error).message);
      }
    }
    if (!this.competitions.size) throw failure ?? new ProviderError('PitchAPI chưa trả lịch cho các giải đã chọn.');
  }

  async listCompetitions(): Promise<NCompetition[]> {
    // Không để lỗi tải lịch chặn worker live, nơi trả kết quả dự phòng theo ID đã ghép.
    if (!this.refreshing) this.refreshing = this.refresh().finally(() => { this.refreshing = undefined; });
    await this.refreshing;
    return [...this.competitions.values()];
  }

  async listFixtures(competitionId: string, seasonYear: number) {
    return this.schedules.get(`${competitionId}:${seasonYear}`)?.fixtures ?? [];
  }

  async matchingFixture(competitionId: string, seasonYear: number, sameMatch: (candidate: NFixture) => boolean) {
    const key = `${competitionId}:${seasonYear}`;
    let schedule = this.schedules.get(key);
    if (!schedule || schedule.expires <= Date.now()) {
      const response = await this.http.get<{ matches: Match[] }>(`/leagues/${encodeURIComponent(competitionId)}/matches`,
        { season: `${seasonYear}/${seasonYear + 1}`, status: 'all' });
      if (response.stale || !Array.isArray(response.data?.matches)) return null;
      const fixtures = response.data.matches.flatMap((row) => {
        const f = normalizeFixture(row, competitionId, seasonYear);
        return f ? [f] : [];
      });
      schedule = { fixtures, expires: Date.now() + 20 * 60_000 };
      this.schedules.set(key, schedule);
    }
    const matches = schedule.fixtures.filter(sameMatch);
    return matches.length === 1 ? matches[0] : null;
  }

  async pitchDetail(original: NFixture, visualOnly = false): Promise<NFixtureDetail> {
    const path = `/matches/${encodeURIComponent(original.providerId)}`;
    // Trước giờ đá dùng hồ sơ trận và đội hình. Từ giờ khai cuộc, snapshot live phát hiện trạng thái mới.
    const useLive = statusGroupOf(original.statusCode) === 'live' ||
      (statusGroupOf(original.statusCode) === 'scheduled' && Date.parse(original.kickoffAt) <= Date.now());
    let fixture = original;
    let live: Json | null = null;
    let isPlayoff: boolean | undefined;
    if (!visualOnly && useLive) {
      const result = await this.http.get<Json>(`${path}/live`);
      if (result.stale || result.data.stale) throw new SourceHttpError(503, 'STALE_LIVE_SNAPSHOT', 'pitchapi');
      live = result.data;
      const code = pitchStatus[live.clock?.period] ?? pitchStatus[live.status];
      if (live.match_id !== original.providerId || !code) throw new SourceHttpError(503, 'INVALID_LIVE_SNAPSHOT', 'pitchapi');
      fixture = { ...original, statusCode: code, elapsed: numeric(live.clock?.minute),
        elapsedExtra: numeric(live.clock?.added), homeGoals: numeric(live.score_home), awayGoals: numeric(live.score_away) };
    }
    if (!visualOnly && (!live || live.status === 'finished' || statusGroupOf(fixture.statusCode) === 'finished')) {
      const result = await this.http.get<Match>(path);
      const normalized = normalizeFixture(result.data, original.competitionProviderId, original.seasonYear);
      if (!normalized || normalized.providerId !== original.providerId || result.stale ||
          normalized.home.providerId !== original.home.providerId || normalized.away.providerId !== original.away.providerId) {
        throw new SourceHttpError(503, 'INVALID_MATCH_SNAPSHOT', 'pitchapi');
      }
      fixture = { ...normalized, round: normalized.round ?? original.round };
      isPlayoff = result.data.has_playoff;
    }
    const group = statusGroupOf(fixture.statusCode);
    const played = group === 'live' || group === 'finished';
    const complete = group === 'finished';
    // Các dữ liệu bổ sung có thể thiếu hoặc hết quota sau khi tỉ số chính đã tải thành công.
    const extra = async <T>(part: string, parameters: Record<string, string> = {}): Promise<T | null> => {
      try {
        return await this.http.optional<T>(`${path}/${part}`, [403, 404, 409], parameters);
      } catch (error) {
        if (!(error instanceof SourceHttpError) || (error.status !== 429 && error.status < 500)) throw error;
        return null;
      }
    };
    const savedLineups = await extra<Json>('lineups');
    const official = lineupFrom(savedLineups, fixture) ?? [];
    const liveLineups = lineupFrom(live?.lineups ?? null, fixture) ?? [];
    const lineups = [...official, ...liveLineups.filter((side) => !official.some((item) => item.teamProviderId === side.teamProviderId))];
    const rawEvents = visualOnly || !played ? null : complete
      ? (await extra<{ events: Json[] }>('events'))?.events ?? null : live?.events ?? null;
    const events = Array.isArray(rawEvents) ? eventsFrom(rawEvents, !complete, fixture) : null;
    if (complete && isPlayoff === false && Array.isArray(rawEvents) && rawEvents.length) {
      const atHalf = rawEvents.filter((e: Json) => Number(e.minute) <= 45 && e.score_home != null && e.score_away != null).at(-1);
      if (atHalf) fixture = { ...fixture, htHome: numeric(atHalf.score_home), htAway: numeric(atHalf.score_away) };
    }
    const box = !visualOnly && complete ? await extra<Json>('stats') : null;
    const total = Array.isArray(box?.periods) ? box.periods.find((p: Json) => ['all', 'fulltime', 'fullmatch'].includes(keyOf(String(p.period)))) : null;
    const stats = statsFrom(complete ? (total?.groups ?? []).flatMap((g: Json) => g.items ?? []) : live?.stats ?? []);
    const playerRows: Json[] | null = visualOnly ? null : complete ? await extra<Json[]>('players') : played
      ? (['home', 'away'] as const).flatMap((side) =>
        [...(live?.lineups?.[side]?.starters ?? []), ...(live?.lineups?.[side]?.subs ?? [])]
          .map((p: Json) => ({ ...p, team_id: fixture[side].providerId }))) : null;
    const playerPhotos = new Map((Array.isArray(playerRows) ? playerRows : []).flatMap((row) => {
      const player = row.player ?? row;
      const id = string(player.id ?? player.player_id), photo = httpsImage(player.image_url);
      return id && photo ? [[id, photo] as const] : [];
    }));
    for (const lineup of lineups) for (const player of [...lineup.startXI, ...lineup.substitutes]) {
      if (player.providerId) player.photoUrl ??= playerPhotos.get(player.providerId);
    }
    const shots = played ? shotsFrom(await extra<Json>('shots'), fixture) : null;
    const heatmaps = played ? heatmapsFrom(await extra<Json>('heatmaps', { frame: 'acting_ltr' }), fixture) : null;
    return { fixture, events, stats, lineups: lineups.length ? lineups : null, players: playersFrom(Array.isArray(playerRows) ? playerRows : [], lineups),
      shots, heatmaps, source: 'pitchapi', formatVersion: complete && Array.isArray(playerRows) ? PITCHAPI_DETAIL_VERSION : undefined };
  }

  async readFixtures(ids: string[]) {
    return (await this.storedFixtures(ids)).map(storedFixture);
  }

  storedFixtures(ids: string[]) {
    return query<StoredFixture>(`SELECT f.*, c.provider_id AS league_id, s.year,
        h.provider_id AS home_id, a.provider_id AS away_id, h.name AS home_name, a.name AS away_name,
        h.logo_url AS home_logo, a.logo_url AS away_logo
      FROM fixtures f JOIN competitions c ON c.id = f.competition_id JOIN seasons s ON s.id = f.season_id
      JOIN teams h ON h.id = f.home_team_id JOIN teams a ON a.id = f.away_team_id
      WHERE f.provider = 'pitchapi' AND f.provider_id = ANY($1::text[])`, [ids]);
  }

}
