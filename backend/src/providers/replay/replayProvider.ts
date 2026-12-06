import { config } from '../../config.js';
import {
  FootballProvider,
  NCompetition,
  NEvent,
  NFixture,
  NFixtureDetail,
  NLineup,
  NotificationType,
  NPlayer,
  NPlayerHeatmap,
  NPlayerMatchStat,
  NShot,
  NSourcePrediction,
  NStandingRow,
  NStat,
  NTeam,
  statusGroupOf,
} from '../types.js';
import { buildHeatmaps, buildShots, isScorerGoal, shotPlan } from './visuals.js';
import { buildTeams, mulberry32, pick, poisson, ReplayTeam, Rng } from './world.js';

/**
 * Nguồn "Dữ liệu mô phỏng / Chế độ phát lại" (mục 10 của đặc tả).
 *
 * Toàn bộ lịch thi đấu được sinh xác định (cùng seed → cùng kết quả) và neo theo thời điểm
 * khởi động. Một trận "kịch bản" bắt đầu sau ~3 phút và được phát lại nhanh (REPLAY_SPEED),
 * chứa đủ các tình huống kiểm thử bắt buộc:
 *   - cùng một sự kiện bị nguồn trả về 2 lần (trùng lặp)
 *   - nguồn sửa phút của bàn thắng (đính chính)
 *   - VAR kiểm tra → bàn thắng bị hủy → tỉ số giảm
 *   - thẻ vàng thứ hai, penalty, thay người ở phút bù giờ
 * Ngoài ra: một trận đổi giờ (để kiểm tra lịch nhắc), một trận hoãn, một trận bị hủy,
 * một trận cúp kết thúc bằng luân lưu, mùa trước thiếu thống kê/đội hình (BR02).
 *
 * Như API-Football, nguồn này KHÔNG cấp mã sự kiện ổn định → backend phải dùng dấu vân tay (BR04).
 */

type Side = 'home' | 'away';

interface ScriptEvent {
  type: NEvent['type'];
  detail: string;
  detailRaw: string;
  comment?: string | null;
  minute: number;
  extra?: number | null;
  side: Side;
  player: string | null;
  playerPid?: string | null;
  assist?: string | null;
  appearT: number;
  removeT?: number;
  revisions?: { fromT: number; minute: number; extra: number | null }[];
  duplicateUntilT?: number;
}

type Pair = [number, number];

interface Script {
  events: ScriptEvent[];
  stats: {
    possession: Pair;
    total_shots: Pair;
    shots_on_target: Pair;
    corners: Pair | null;
    fouls: Pair | null;
  } | null;
  xg: Pair | null;
  lineups: boolean;
  /** FR09: nguồn có thống kê cầu thủ / có chấm điểm cầu thủ cho trận này hay không */
  playerStats: boolean;
  playerRatings: boolean;
  finalStatus: 'FT' | 'AET' | 'PEN';
  statusOverride?: 'PST' | 'CANC';
  /** Bàn thắng hiệp phụ (trận cúp) — chỉ dùng cho trận đã kết thúc */
  extraTimeGoals?: Pair;
}

interface RFixture {
  providerId: string;
  competitionProviderId: string;
  seasonYear: number;
  round: string;
  kickoffMs: number;
  kickoffChanges?: { atMs: number; kickoffMs: number }[];
  home: ReplayTeam;
  away: ReplayTeam;
  referee: string;
  script: Script;
}

const LEAGUE_ID = 'R-L1';
const CUP_ID = 'R-CUP';
const ICT_OFFSET_MS = 7 * 3600 * 1000;
const REFEREES = ['Ngô Duy Lân', 'Trần Ngọc Nhớ', 'Hoàng Ngọc Hà', 'Nguyễn Mạnh Hải', 'Lê Vũ Linh', 'Phùng Đình Dũng'];

/** Đổi phút thi đấu → "đồng hồ phát lại" t (đơn vị = 1 phút thi đấu). Nghỉ giữa hiệp: t ∈ [47, 50). */
function toT(minute: number, extra?: number | null): number {
  const e = extra ?? 0;
  return minute <= 45 ? minute - 1 + e : 50 + (minute - 46) + e;
}
const T_HT_START = 47;
const T_2H_START = 50;
const T_FULL = 98;

/** Trận kịch bản bắt đầu sau 3 phút kể từ mốc phát lại (đủ thời gian để dự đoán tỉ số). */
export const SCRIPTED_KICKOFF_OFFSET_MS = 3 * 60_000;

export class ReplayProvider implements FootballProvider {
  readonly name = 'replay' as const;
  readonly ratingSourceLabel = 'Nguồn dữ liệu mô phỏng';
  /** Nguồn mô phỏng không có endpoint dự đoán → chỉ có nhận định định tính (FR13). */
  readonly supportsPredictions = false;
  /** FR19: dữ liệu tọa độ ở chế độ này là dữ liệu MẪU — luôn hiển thị nhãn này trên biểu đồ. */
  readonly coordinatesLabel = 'Dữ liệu mẫu (chế độ demo) — không phải tọa độ thật';
  private teams: ReplayTeam[] = buildTeams();
  private fixtures = new Map<string, RFixture>();
  anchorMs = Date.now();
  /** Có thể ghi đè trong test để điều khiển thời gian. */
  now: () => number = () => Date.now();

  constructor(private speed = config.replaySpeed) {
    this.generate();
  }

  /** Phát lại từ đầu (quản trị viên dùng khi demo). */
  restart(anchorMs = Date.now()) {
    this.anchorMs = anchorMs;
    this.generate();
  }

  get scriptedLiveFixtureId() {
    return 'R-F-2026-8-2';
  }

  supportedNotificationTypes(): NotificationType[] {
    return ['pre_match', 'kickoff', 'goal', 'red_card', 'full_time'];
  }

  async getPrediction(): Promise<NSourcePrediction | null> {
    return null;
  }

  private unitMs() {
    return 60000 / this.speed;
  }

  // ------------------------------------------------------------------ sinh dữ liệu
  private generate() {
    this.fixtures.clear();
    const rng = mulberry32(8_2026);
    const day0 = startOfIctDay(this.anchorMs);
    const ictTime = (dayMs: number, h: number, m: number) => dayMs + (h * 60 + m) * 60000 - ICT_OFFSET_MS;
    const rounds = roundRobin(this.teams.length);

    // ---- Giải VĐ Mô phỏng, mùa 2025 (đã kết thúc; nguồn chỉ có diễn biến, thiếu thống kê/đội hình)
    rounds.forEach((pairs, ri) => {
      const day = day0 - 365 * 86400000 + ri * 7 * 86400000;
      pairs.forEach(([h, a], mi) => {
        this.add({
          providerId: `R-F-2025-${ri + 1}-${mi + 1}`,
          competitionProviderId: LEAGUE_ID,
          seasonYear: 2025,
          round: `Regular Season - ${ri + 1}`,
          kickoffMs: ictTime(day, mi < 2 ? 17 : 19, mi < 2 ? 0 : 15),
          home: this.teams[h],
          away: this.teams[a],
          referee: pick(rng, REFEREES),
          script: genScript(rng, this.teams[h], this.teams[a], { stats: false, xg: false, lineups: false, playerStats: false, playerRatings: false }),
        });
      });
    });

    // ---- Mùa 2026 (đang diễn ra). Vòng 8 là "hôm nay".
    rounds.forEach((pairs, ri) => {
      const round = ri + 1;
      const day = day0 + (round - 8) * 7 * 86400000;
      pairs.forEach(([h, a], mi) => {
        const home = this.teams[h];
        const away = this.teams[a];
        const id = `R-F-2026-${round}-${mi + 1}`;
        const base: RFixture = {
          providerId: id,
          competitionProviderId: LEAGUE_ID,
          seasonYear: 2026,
          round: `Regular Season - ${round}`,
          kickoffMs: ictTime(day, mi < 2 ? 17 : 19, mi < 2 ? 0 : 15),
          home,
          away,
          referee: pick(rng, REFEREES),
          script: genScript(rng, home, away, { stats: true, xg: true, lineups: true, playerStats: true, playerRatings: true }),
        };
        if (round === 5 && mi === 0 && base.script.stats) {
          // Nguồn thiếu một số chỉ số → phải hiện "Chưa có dữ liệu", không phải 0 (BR02)
          base.script.stats.corners = null;
          base.script.stats.fouls = null;
        }
        if (round === 6 && mi === 2) base.script.statusOverride = 'PST';
        if (round === 8) {
          if (mi === 0) base.kickoffMs = this.anchorMs - 3 * 3600_000;
          if (mi === 1) {
            base.kickoffMs = this.anchorMs + SCRIPTED_KICKOFF_OFFSET_MS;
            base.script = scriptedLiveMatch(home, away);
          }
          if (mi === 2) base.kickoffMs = this.anchorMs + 17 * 60_000;
          if (mi === 3) {
            // Đổi lịch: ban đầu +20 phút, sau 2 phút nguồn báo lùi sang +45 phút
            base.kickoffMs = this.anchorMs + 20 * 60_000;
            base.kickoffChanges = [{ atMs: this.anchorMs + 2 * 60_000, kickoffMs: this.anchorMs + 45 * 60_000 }];
          }
        }
        this.add(base);
      });
    });

    // ---- Cúp Mô phỏng 2026 — thể thức loại trực tiếp, không có bảng xếp hạng
    const cupPairs: Pair[] = [
      [0, 7],
      [1, 6],
      [2, 5],
      [3, 4],
    ];
    cupPairs.forEach(([h, a], i) => {
      const home = this.teams[h];
      const away = this.teams[a];
      const f: RFixture = {
        providerId: `R-C-2026-QF-${i + 1}`,
        competitionProviderId: CUP_ID,
        seasonYear: 2026,
        round: 'Quarter-finals',
        kickoffMs: 0,
        home,
        away,
        referee: pick(rng, REFEREES),
        script: genScript(rng, home, away, { stats: true, xg: false, lineups: true, playerStats: true, playerRatings: false }),
      };
      if (i === 0) {
        f.kickoffMs = ictTime(day0 - 86400000, 19, 0);
        f.script = genScript(rng, home, away, { stats: true, xg: false, lineups: true, playerStats: true, playerRatings: false, forceScore: [1, 1] });
        f.script.finalStatus = 'PEN';
        f.script.extraTimeGoals = [0, 0];
      } else if (i === 1) {
        f.kickoffMs = ictTime(day0 - 86400000, 17, 0);
      } else if (i === 2) {
        f.kickoffMs = ictTime(day0 + 86400000, 18, 0);
        f.script.statusOverride = 'CANC';
      } else {
        f.kickoffMs = ictTime(day0 + 2 * 86400000, 19, 0);
      }
      this.add(f);
    });
  }

  private add(f: RFixture) {
    this.fixtures.set(f.providerId, f);
  }

  // ------------------------------------------------------------------ FootballProvider
  async listCompetitions(): Promise<NCompetition[]> {
    const year = (y: number, current: boolean) => ({
      year: y,
      label: String(y),
      startDate: `${y}-02-01`,
      endDate: `${y}-11-30`,
      current,
    });
    return [
      {
        providerId: LEAGUE_ID,
        name: 'Giải VĐ Mô phỏng',
        country: 'Việt Nam',
        type: 'league',
        logoUrl: null,
        hasStandings: true,
        seasons: [year(2025, false), year(2026, true)],
      },
      {
        providerId: CUP_ID,
        name: 'Cúp Mô phỏng',
        country: 'Việt Nam',
        type: 'cup',
        logoUrl: null,
        hasStandings: false,
        seasons: [year(2026, true)],
      },
    ];
  }

  async listTeams(): Promise<NTeam[]> {
    return this.teams.map(toNTeam);
  }

  async listFixtures(competitionProviderId: string, seasonYear: number): Promise<NFixture[]> {
    const now = this.now();
    return [...this.fixtures.values()]
      .filter((f) => f.competitionProviderId === competitionProviderId && f.seasonYear === seasonYear)
      .map((f) => this.stateAt(f, now).fixture);
  }

  async getFixtureDetails(providerIds: string[]): Promise<NFixtureDetail[]> {
    const now = this.now();
    return providerIds.map((id) => this.fixtures.get(id)).filter((f): f is RFixture => !!f).map((f) => this.stateAt(f, now));
  }

  async getStandings(competitionProviderId: string, seasonYear: number): Promise<NStandingRow[] | null> {
    if (competitionProviderId !== LEAGUE_ID) return null;
    const now = this.now();
    const table = new Map<string, NStandingRow & { results: { at: number; r: string }[] }>();
    for (const t of this.teams) {
      table.set(t.providerId, {
        team: toNTeam(t),
        group: '',
        rank: 0,
        points: 0,
        played: 0,
        win: 0,
        draw: 0,
        lose: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        form: null,
        results: [],
      });
    }
    for (const f of this.fixtures.values()) {
      if (f.competitionProviderId !== LEAGUE_ID || f.seasonYear !== seasonYear) continue;
      const s = this.stateAt(f, now).fixture;
      if (statusGroupOf(s.statusCode) !== 'finished' || s.homeGoals === null || s.awayGoals === null) continue;
      const h = table.get(f.home.providerId)!;
      const a = table.get(f.away.providerId)!;
      const apply = (row: typeof h, gf: number, ga: number, at: number) => {
        row.played++;
        row.goalsFor += gf;
        row.goalsAgainst += ga;
        const r = gf > ga ? 'W' : gf === ga ? 'D' : 'L';
        if (r === 'W') {
          row.win++;
          row.points += 3;
        } else if (r === 'D') {
          row.draw++;
          row.points += 1;
        } else row.lose++;
        row.results.push({ at, r });
      };
      apply(h, s.homeGoals, s.awayGoals, f.kickoffMs);
      apply(a, s.awayGoals, s.homeGoals, f.kickoffMs);
    }
    const rows = [...table.values()].sort(
      (x, y) =>
        y.points - x.points ||
        y.goalsFor - y.goalsAgainst - (x.goalsFor - x.goalsAgainst) ||
        y.goalsFor - x.goalsFor ||
        x.team.name.localeCompare(y.team.name, 'vi'),
    );
    return rows.map(({ results, ...row }, i) => ({
      ...row,
      rank: i + 1,
      form: results.length ? results.sort((p, q) => p.at - q.at).slice(-5).map((x) => x.r).join('') : null,
    }));
  }

  async getSquad(teamProviderId: string): Promise<NPlayer[] | null> {
    const t = this.teams.find((x) => x.providerId === teamProviderId);
    return t ? t.squad.map(({ lineupPos: _p, ...p }) => p) : null;
  }

  // ------------------------------------------------------------------ trạng thái tại thời điểm
  private effectiveKickoff(f: RFixture, now: number): number {
    let k = f.kickoffMs;
    for (const c of f.kickoffChanges ?? []) if (now >= c.atMs) k = c.kickoffMs;
    return k;
  }

  stateAt(f: RFixture, now: number): NFixtureDetail {
    const kickoff = this.effectiveKickoff(f, now);
    const s = f.script;
    const t = (now - kickoff) / this.unitMs();

    let statusCode: string;
    let elapsed: number | null = null;
    let extra: number | null = null;
    if (s.statusOverride) statusCode = s.statusOverride;
    else if (t < 0) statusCode = 'NS';
    else if (t < T_HT_START) {
      statusCode = '1H';
      const m = Math.floor(t) + 1;
      elapsed = Math.min(45, m);
      extra = m > 45 ? m - 45 : null;
    } else if (t < T_2H_START) {
      statusCode = 'HT';
      elapsed = 45;
    } else if (t < T_FULL) {
      statusCode = '2H';
      const m = 46 + Math.floor(t - T_2H_START);
      elapsed = Math.min(90, m);
      extra = m > 90 ? m - 90 : null;
    } else {
      statusCode = s.finalStatus;
      elapsed = s.finalStatus === 'FT' ? 90 : 120;
    }
    const group = statusGroupOf(statusCode);
    const started = group === 'live' || group === 'finished';
    const tEff = group === 'finished' ? Number.POSITIVE_INFINITY : t;

    // Sự kiện đang hiển thị tại thời điểm t
    const visible: NEvent[] = [];
    if (started) {
      for (const e of s.events) {
        if (e.appearT > tEff) continue;
        if (e.removeT !== undefined && e.removeT <= tEff) continue;
        let minute = e.minute;
        let ex = e.extra ?? null;
        for (const r of e.revisions ?? []) if (r.fromT <= tEff) [minute, ex] = [r.minute, r.extra];
        const team = e.side === 'home' ? f.home : f.away;
        const ne: NEvent = {
          providerEventId: null,
          type: e.type,
          detail: e.detail,
          detailRaw: e.detailRaw,
          comment: e.comment ?? null,
          minute,
          extraMinute: ex,
          teamProviderId: team.providerId,
          playerProviderId: e.playerPid ?? null,
          playerName: e.player,
          assistName: e.assist ?? null,
        };
        visible.push(ne);
        if (e.duplicateUntilT !== undefined && tEff < e.duplicateUntilT) visible.push({ ...ne }); // nguồn gửi trùng
      }
    }

    // Tỉ số tính từ bàn thắng đang có hiệu lực (giống cách nguồn thật cập nhật)
    const goalsFor = (side: Side, upToT = Number.POSITIVE_INFINITY) => {
      const teamPid = (side === 'home' ? f.home : f.away).providerId;
      const seen = new Set<string>();
      let n = 0;
      for (const e of visible) {
        const k = `${e.type}|${e.detail}|${e.teamProviderId}|${e.playerName}|${e.minute}`;
        if (seen.has(k)) continue; // bản trùng không làm tăng tỉ số
        seen.add(k);
        if (e.type !== 'GOAL' || e.detail === 'MISSED_PENALTY') continue;
        if (toT(e.minute, e.extraMinute) > upToT) continue;
        const benefits = e.detail === 'OWN_GOAL' ? e.teamProviderId !== teamPid : e.teamProviderId === teamPid;
        if (benefits) n++;
      }
      return n;
    };

    let homeGoals: number | null = null;
    let awayGoals: number | null = null;
    let htHome: number | null = null;
    let htAway: number | null = null;
    let ftHome: number | null = null;
    let ftAway: number | null = null;
    if (started) {
      homeGoals = goalsFor('home');
      awayGoals = goalsFor('away');
      if (tEff >= T_HT_START) {
        htHome = goalsFor('home', T_HT_START);
        htAway = goalsFor('away', T_HT_START);
      }
      if (group === 'finished') {
        ftHome = homeGoals;
        ftAway = awayGoals;
        if (s.extraTimeGoals) {
          homeGoals += s.extraTimeGoals[0];
          awayGoals += s.extraTimeGoals[1];
        }
      }
    }

    const fixture: NFixture = {
      providerId: f.providerId,
      competitionProviderId: f.competitionProviderId,
      seasonYear: f.seasonYear,
      round: f.round,
      kickoffAt: new Date(kickoff).toISOString(),
      statusCode,
      elapsed,
      elapsedExtra: extra,
      home: toNTeam(f.home),
      away: toNTeam(f.away),
      homeGoals,
      awayGoals,
      htHome,
      htAway,
      ftHome,
      ftAway,
      venueName: f.home.venueName,
      venueCity: f.home.venueCity,
      referee: f.referee,
    };

    // Bàn thắng do cầu thủ của đội ghi (đang có hiệu lực, bỏ bản trùng) — mỗi bàn là một cú sút thành bàn
    const scorerGoals = (side: Side): NEvent[] => {
      const teamPid = (side === 'home' ? f.home : f.away).providerId;
      const seen = new Set<string>();
      return visible.filter((e) => {
        const k = `${e.type}|${e.detail}|${e.teamProviderId}|${e.playerName}|${e.minute}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return e.type === 'GOAL' && isScorerGoal(e.detail) && e.teamProviderId === teamPid;
      });
    };
    const frac = group === 'finished' ? 1 : Math.max(0, Math.min(1, t / T_FULL));
    const plan = s.stats
      ? (['home', 'away'] as Side[]).map((side, i) =>
          shotPlan(
            s.stats!.total_shots[i],
            s.stats!.shots_on_target[i],
            s.events.filter((e) => e.type === 'GOAL' && isScorerGoal(e.detail) && e.side === side && e.removeT === undefined).length,
          ),
        )
      : null;

    // Thống kê: chỉ có khi trận đã bắt đầu và nguồn hỗ trợ
    let stats: NStat[] | null = null;
    if (started && s.stats && plan) {
      const grow = (p: Pair | null): Pair | null => (p ? [Math.floor(p[0] * frac), Math.floor(p[1] * frac)] : null);
      // Cú sút được đếm từ cùng danh sách dùng cho bản đồ cú sút → số liệu và bản đồ luôn khớp nhau
      const onTarget: Pair = [scorerGoals('home').length + Math.floor(plan[0].nonGoalOn * frac), scorerGoals('away').length + Math.floor(plan[1].nonGoalOn * frac)];
      const shots: Pair = [onTarget[0] + Math.floor(plan[0].off * frac), onTarget[1] + Math.floor(plan[1].off * frac)];
      const wobble = group === 'finished' ? 0 : Math.round(Math.sin(t / 7) * 3);
      const posH = Math.round(50 + (s.stats.possession[0] - 50) * Math.min(1, 0.4 + frac)) + wobble;
      const cards = (detail: string[], side: Side) => {
        const pid = (side === 'home' ? f.home : f.away).providerId;
        const keys = new Set(visible.filter((e) => e.type === 'CARD' && detail.includes(e.detail) && e.teamProviderId === pid).map((e) => `${e.playerName}|${e.minute}|${e.detail}`));
        return keys.size;
      };
      const corners = grow(s.stats.corners);
      const fouls = grow(s.stats.fouls);
      stats = [
        { key: 'possession', home: posH, away: 100 - posH },
        { key: 'total_shots', home: shots[0], away: shots[1] },
        { key: 'shots_on_target', home: onTarget[0], away: onTarget[1] },
        { key: 'corners', home: corners?.[0] ?? null, away: corners?.[1] ?? null },
        { key: 'fouls', home: fouls?.[0] ?? null, away: fouls?.[1] ?? null },
        { key: 'yellow_cards', home: cards(['YELLOW', 'SECOND_YELLOW'], 'home'), away: cards(['YELLOW', 'SECOND_YELLOW'], 'away') },
        { key: 'red_cards', home: cards(['RED', 'SECOND_YELLOW'], 'home'), away: cards(['RED', 'SECOND_YELLOW'], 'away') },
      ];
      if (s.xg) {
        stats.push({ key: 'expected_goals', home: round2(s.xg[0] * frac), away: round2(s.xg[1] * frac) });
      }
    }

    // Đội hình: nguồn công bố khoảng 60 phút (thời gian thật) trước giờ bóng lăn
    let lineups: NLineup[] | null = null;
    const lineupsPublished = started || now >= kickoff - 60 * 60_000;
    if (s.lineups && lineupsPublished && group !== 'postponed' && group !== 'cancelled') {
      lineups = [f.home, f.away].map((team) => ({
        teamProviderId: team.providerId,
        formation: '4-3-3',
        coach: team.coach,
        startXI: team.squad.slice(0, 11).map((p) => ({ providerId: p.providerId, name: p.name, number: p.number, position: p.lineupPos })),
        substitutes: team.squad.slice(11).map((p) => ({ providerId: p.providerId, name: p.name, number: p.number, position: p.lineupPos })),
      }));
    }

    // P2 (FR19/FR20): tọa độ mẫu chỉ có cho các trận nguồn mô phỏng có thống kê và đội hình
    let shots: NShot[] | null = null;
    let heatmaps: NPlayerHeatmap[] | null = null;
    if (s.stats && s.lineups && plan && group !== 'postponed' && group !== 'cancelled') {
      if (!started) {
        shots = [];
        heatmaps = [];
      } else {
        const nowT = group === 'finished' ? T_FULL : t;
        shots = (['home', 'away'] as Side[]).flatMap((side, i) =>
          buildShots({
            fixtureKey: f.providerId,
            side,
            team: side === 'home' ? f.home : f.away,
            goals: scorerGoals(side),
            nonGoalOn: plan[i].nonGoalOn,
            off: plan[i].off,
            frac,
            script: s.events,
          }),
        );
        heatmaps = [...buildHeatmaps(f.providerId, f.home, 'home', s.events, nowT), ...buildHeatmaps(f.providerId, f.away, 'away', s.events, nowT)];
      }
    }

    const players = started && s.playerStats ? this.playerStats(f, t, group === 'finished', visible, stats, [homeGoals ?? 0, awayGoals ?? 0], shots) : null;
    return { fixture, events: started ? visible : [], stats, lineups, players, shots, heatmaps };
  }

  /** Thống kê cầu thủ theo trận, nhất quán với diễn biến đang hiển thị. */
  private playerStats(f: RFixture, t: number, finished: boolean, visibleRaw: NEvent[], stats: NStat[] | null, score: Pair, shotList: NShot[] | null): NPlayerMatchStat[] {
    const seen = new Set<string>();
    const visible = visibleRaw.filter((e) => {
      const k = `${e.type}|${e.detail}|${e.teamProviderId}|${e.playerName}|${e.minute}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const nowMinute = finished ? 90 : t < T_HT_START ? Math.min(45, Math.floor(t) + 1) : t < T_2H_START ? 45 : Math.min(90, 46 + Math.floor(t - T_2H_START));
    const stat = (key: string, side: 0 | 1) => {
      const v = stats?.find((x) => x.key === key);
      return (side === 0 ? v?.home : v?.away) ?? 0;
    };
    const out: NPlayerMatchStat[] = [];
    ([f.home, f.away] as ReplayTeam[]).forEach((team, sideIdx) => {
      const side = sideIdx as 0 | 1;
      const rng = mulberry32(hashStr(`${f.providerId}|${team.providerId}`));
      const subs = visible.filter((e) => e.type === 'SUBST' && e.teamProviderId === team.providerId);
      const inAt = new Map(subs.map((e) => [e.playerName, e.minute]));
      const outAt = new Map(subs.map((e) => [e.assistName, e.minute]));
      const played = team.squad.filter((p, i) => i < 11 || inAt.has(p.name));
      const weightOf = (pos: string) => (pos === 'F' ? 5 : pos === 'M' ? 3 : pos === 'D' ? 1 : 0);
      const totalWeight = played.reduce((sum, p) => sum + weightOf(p.lineupPos), 0) || 1;
      const teamShots = stat('total_shots', side);
      const teamOn = stat('shots_on_target', side);
      const oppOn = stat('shots_on_target', side === 0 ? 1 : 0);
      const oppGoals = score[side === 0 ? 1 : 0];
      const lead = Math.sign(score[side] - score[side === 0 ? 1 : 0]);
      for (const p of team.squad) {
        // Luôn rút cùng số lượng giá trị ngẫu nhiên cho mỗi cầu thủ → số liệu ổn định theo thời gian
        const r1 = rng();
        const r2 = rng();
        const r3 = rng();
        if (!played.includes(p)) continue;
        const start = inAt.get(p.name) ?? 0;
        const end = Math.min(outAt.get(p.name) ?? nowMinute, nowMinute);
        const minutes = Math.max(1, end - start);
        const frac = minutes / 90;
        const mine = (pred: (e: NEvent) => boolean) => visible.filter((e) => e.teamProviderId === team.providerId && pred(e)).length;
        const goals = mine((e) => e.type === 'GOAL' && e.detail !== 'OWN_GOAL' && e.detail !== 'MISSED_PENALTY' && e.playerName === p.name);
        const assists = mine((e) => e.type === 'GOAL' && e.assistName === p.name);
        const yellow = mine((e) => e.type === 'CARD' && (e.detail === 'YELLOW' || e.detail === 'SECOND_YELLOW') && e.playerName === p.name);
        const red = mine((e) => e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW') && e.playerName === p.name);
        const share = weightOf(p.lineupPos) / totalWeight;
        // Có danh sách cú sút → đếm đúng từ danh sách (khớp bản đồ cú sút); nếu không thì ước lượng như trước
        const myShots = shotList?.filter((x) => x.teamProviderId === team.providerId && x.playerProviderId === p.providerId) ?? null;
        const shotsTotal = myShots ? myShots.length : Math.max(goals, Math.round(teamShots * share * (0.7 + r1 * 0.6)));
        const shotsOn = myShots
          ? myShots.filter((x) => x.outcome === 'goal' || x.outcome === 'saved').length
          : Math.min(shotsTotal, Math.max(goals, Math.round(teamOn * share * (0.7 + r1 * 0.6))));
        const passBase = p.lineupPos === 'G' ? 28 : p.lineupPos === 'D' ? 52 : p.lineupPos === 'M' ? 58 : 24;
        const passesTotal = Math.round(passBase * frac * (0.8 + r2 * 0.4));
        const passesKey = p.lineupPos === 'G' ? 0 : Math.round((p.lineupPos === 'M' ? 2.2 : p.lineupPos === 'F' ? 1.4 : 0.5) * frac * (0.5 + r3));
        const tackles = Math.round((p.lineupPos === 'D' ? 3 : p.lineupPos === 'M' ? 2 : p.lineupPos === 'F' ? 0.6 : 0) * frac * (0.5 + r2));
        const oppSaved = shotList?.filter((x) => x.teamProviderId !== team.providerId && x.outcome === 'saved').length ?? null;
        const saves = p.lineupPos === 'G' && start === 0 ? (oppSaved ?? Math.max(0, oppOn - oppGoals)) : p.lineupPos === 'G' ? 0 : null;
        let rating: number | null = null;
        if (f.script.playerRatings) {
          const raw = 6.4 + goals * 0.9 + assists * 0.5 + lead * 0.3 + (r3 - 0.5) * 0.8 - yellow * 0.2 - red * 1.2 + (saves ?? 0) * 0.12 + passesKey * 0.1;
          rating = Math.round(Math.max(5.5, Math.min(9.8, raw)) * 10) / 10;
        }
        out.push({
          teamProviderId: team.providerId,
          playerProviderId: p.providerId,
          name: p.name,
          number: p.number,
          position: p.lineupPos,
          substitute: inAt.has(p.name),
          minutes,
          rating,
          goals,
          assists,
          shotsTotal,
          shotsOn,
          passesTotal,
          passesKey,
          tackles,
          saves,
          yellow,
          red,
        });
      }
    });
    return out;
  }
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ==================================================================== tiện ích sinh dữ liệu

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function startOfIctDay(ms: number) {
  const local = ms + ICT_OFFSET_MS;
  return local - (local % 86400000);
}

function toNTeam(t: ReplayTeam): NTeam {
  return {
    providerId: t.providerId,
    name: t.name,
    shortName: t.shortName,
    country: t.country,
    founded: t.founded,
    venueName: t.venueName,
    venueCity: t.venueCity,
    logoUrl: null,
  };
}

/** Lịch vòng tròn hai lượt (phương pháp xoay vòng): 14 vòng cho 8 đội. */
function roundRobin(n: number): Pair[][] {
  const ids = [...Array(n).keys()];
  const first: Pair[][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: Pair[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    first.push(pairs);
    ids.splice(1, 0, ids.pop()!);
  }
  const second = first.map((pairs) => pairs.map(([a, b]) => [b, a] as Pair));
  return [...first, ...second];
}

interface GenOpts {
  stats: boolean;
  xg: boolean;
  lineups: boolean;
  playerStats: boolean;
  playerRatings: boolean;
  forceScore?: Pair;
}

function genScript(rng: Rng, home: ReplayTeam, away: ReplayTeam, opts: GenOpts): Script {
  const ratio = home.strength / away.strength;
  const gH = opts.forceScore?.[0] ?? Math.min(6, poisson(rng, 1.45 * Math.pow(ratio, 1.6) * 1.08));
  const gA = opts.forceScore?.[1] ?? Math.min(6, poisson(rng, 1.2 * Math.pow(1 / ratio, 1.6)));
  const events: ScriptEvent[] = [];
  const starters = (t: ReplayTeam) => t.squad.slice(0, 11);
  const outfield = (t: ReplayTeam) => starters(t).filter((p) => p.lineupPos !== 'G');
  const weighted = (t: ReplayTeam) => {
    const pool: typeof t.squad = [];
    for (const p of outfield(t)) {
      const w = p.lineupPos === 'F' ? 5 : p.lineupPos === 'M' ? 3 : 1;
      for (let i = 0; i < w; i++) pool.push(p);
    }
    return pick(rng, pool);
  };
  const randMinute = (lo = 1, hi = 90): [number, number | null] => {
    const m = lo + Math.floor(rng() * (hi - lo + 1));
    if ((m === 45 || m === 90) && rng() < 0.6) return [m, 1 + Math.floor(rng() * 4)];
    return [m, null];
  };
  const usedMinutes = new Set<string>();
  const uniqueMinute = (lo?: number, hi?: number): [number, number | null] => {
    for (;;) {
      const mm = randMinute(lo, hi);
      const k = mm.join('+');
      if (!usedMinutes.has(k)) {
        usedMinutes.add(k);
        return mm;
      }
    }
  };

  const addGoals = (side: Side, n: number) => {
    const team = side === 'home' ? home : away;
    const opp = side === 'home' ? away : home;
    for (let i = 0; i < n; i++) {
      const [minute, extra] = uniqueMinute();
      const roll = rng();
      if (roll < 0.04) {
        const og = pick(rng, outfield(opp).filter((p) => p.lineupPos === 'D'));
        events.push({ type: 'GOAL', detail: 'OWN_GOAL', detailRaw: 'Own Goal', minute, extra, side: side === 'home' ? 'away' : 'home', player: og.name, playerPid: og.providerId, appearT: toT(minute, extra) + 0.5 });
      } else {
        const scorer = weighted(team);
        const pen = roll < 0.12;
        const assistant = !pen && rng() < 0.65 ? pick(rng, outfield(team).filter((p) => p.providerId !== scorer.providerId)) : null;
        events.push({
          type: 'GOAL',
          detail: pen ? 'PENALTY_GOAL' : 'NORMAL_GOAL',
          detailRaw: pen ? 'Penalty' : 'Normal Goal',
          minute,
          extra,
          side,
          player: scorer.name,
          playerPid: scorer.providerId,
          assist: assistant?.name ?? null,
          appearT: toT(minute, extra) + 0.5,
        });
      }
    }
  };
  addGoals('home', gH);
  addGoals('away', gA);

  for (const side of ['home', 'away'] as Side[]) {
    const team = side === 'home' ? home : away;
    const yellows = poisson(rng, 1.7);
    const booked: string[] = [];
    for (let i = 0; i < yellows; i++) {
      const p = pick(rng, outfield(team).filter((x) => !booked.includes(x.providerId)));
      if (!p) break;
      booked.push(p.providerId);
      const [minute, extra] = uniqueMinute(10, 88);
      events.push({ type: 'CARD', detail: 'YELLOW', detailRaw: 'Yellow Card', comment: rng() < 0.6 ? 'Foul' : null, minute, extra, side, player: p.name, playerPid: p.providerId, appearT: toT(minute, extra) + 0.3 });
    }
    if (rng() < 0.03) {
      const p = pick(rng, outfield(team).filter((x) => !booked.includes(x.providerId)));
      const [minute, extra] = uniqueMinute(30, 89);
      events.push({ type: 'CARD', detail: 'RED', detailRaw: 'Red Card', minute, extra, side, player: p.name, playerPid: p.providerId, appearT: toT(minute, extra) + 0.3 });
    }
    const bench = team.squad.slice(11).filter((p) => p.lineupPos !== 'G');
    const outs = [...outfield(team)].sort(() => rng() - 0.5).slice(0, 3);
    for (let i = 0; i < 3; i++) {
      const [minute] = uniqueMinute(55, 86);
      const pin = bench[i];
      events.push({ type: 'SUBST', detail: 'SUBST_IN_OUT', detailRaw: `Substitution ${i + 1}`, minute, extra: null, side, player: pin.name, playerPid: pin.providerId, assist: outs[i].name, appearT: toT(minute) + 0.3 });
    }
  }

  let stats: Script['stats'] = null;
  if (opts.stats) {
    const diff = home.strength - away.strength;
    const posH = Math.max(32, Math.min(68, Math.round(50 + diff * 0.9 + (rng() - 0.5) * 10)));
    const shotsH = Math.max(gH + 2, Math.round(9 + diff / 3 + rng() * 6));
    const shotsA = Math.max(gA + 2, Math.round(8 - diff / 3 + rng() * 6));
    const onH = Math.min(shotsH, gH + poisson(rng, 2.5));
    const onA = Math.min(shotsA, gA + poisson(rng, 2.2));
    stats = {
      possession: [posH, 100 - posH],
      total_shots: [shotsH, shotsA],
      shots_on_target: [onH, onA],
      corners: [poisson(rng, 5 + diff / 10), poisson(rng, 4 - diff / 10)],
      fouls: [8 + Math.floor(rng() * 8), 8 + Math.floor(rng() * 8)],
    };
  }
  const xg: Pair | null =
    opts.xg && stats
      ? [round2(gH * 0.45 + stats.shots_on_target[0] * 0.14 + rng() * 0.4), round2(gA * 0.45 + stats.shots_on_target[1] * 0.14 + rng() * 0.4)]
      : null;
  return { events, stats, xg, lineups: opts.lineups, playerStats: opts.playerStats, playerRatings: opts.playerRatings, finalStatus: 'FT' };
}

/**
 * Trận kịch bản phát trực tiếp — tỉ số cuối 2-1.
 * Các mốc đặc biệt (đồng hồ t = phút thi đấu):
 *  - phút 31: bàn gỡ của đội khách bị nguồn trả về 2 lần trong vài lượt lấy dữ liệu,
 *    sau đó nguồn đính chính phút 31 → 32.
 *  - phút 54: đội nhà ghi bàn; phút 55 VAR kiểm tra; phút 56 VAR hủy bàn (việt vị) → tỉ số về 1-1.
 *  - phút 74: thẻ vàng thứ hai → thẻ đỏ; phút 81: penalty.
 */
function scriptedLiveMatch(home: ReplayTeam, away: ReplayTeam): Script {
  const H = (n: number) => home.squad.find((p) => p.number === n)!;
  const A = (n: number) => away.squad.find((p) => p.number === n)!;
  const ev = (e: Omit<ScriptEvent, 'appearT'> & { appearT?: number }): ScriptEvent => ({ appearT: toT(e.minute, e.extra) + 0.5, ...e });
  const events: ScriptEvent[] = [
    ev({ type: 'GOAL', detail: 'NORMAL_GOAL', detailRaw: 'Normal Goal', minute: 12, side: 'home', player: H(9).name, playerPid: H(9).providerId, assist: H(10).name }),
    ev({ type: 'CARD', detail: 'YELLOW', detailRaw: 'Yellow Card', comment: 'Foul', minute: 23, side: 'away', player: A(4).name, playerPid: A(4).providerId }),
    ev({
      type: 'GOAL',
      detail: 'NORMAL_GOAL',
      detailRaw: 'Normal Goal',
      minute: 31,
      side: 'away',
      player: A(9).name,
      playerPid: A(9).providerId,
      assist: A(7).name,
      duplicateUntilT: toT(35),
      revisions: [{ fromT: toT(36), minute: 32, extra: null }],
    }),
    ev({ type: 'SUBST', detail: 'SUBST_IN_OUT', detailRaw: 'Substitution 1', minute: 41, side: 'home', player: H(15).name, playerPid: H(15).providerId, assist: H(5).name }),
    ev({ type: 'GOAL', detail: 'NORMAL_GOAL', detailRaw: 'Normal Goal', minute: 54, side: 'home', player: H(11).name, playerPid: H(11).providerId, assist: H(8).name, removeT: toT(56) + 0.5 }),
    ev({ type: 'VAR', detail: 'VAR_CHECK', detailRaw: 'Goal under review', minute: 55, side: 'home', player: H(11).name, playerPid: H(11).providerId }),
    ev({ type: 'VAR', detail: 'VAR_GOAL_CANCELLED', detailRaw: 'Goal Disallowed - offside', minute: 56, side: 'home', player: H(11).name, playerPid: H(11).providerId }),
    ev({ type: 'SUBST', detail: 'SUBST_IN_OUT', detailRaw: 'Substitution 2', minute: 62, side: 'home', player: H(19).name, playerPid: H(19).providerId, assist: H(7).name }),
    ev({ type: 'SUBST', detail: 'SUBST_IN_OUT', detailRaw: 'Substitution 1', minute: 62, side: 'away', player: A(17).name, playerPid: A(17).providerId, assist: A(8).name }),
    ev({ type: 'CARD', detail: 'YELLOW', detailRaw: 'Yellow Card', minute: 67, side: 'home', player: H(6).name, playerPid: H(6).providerId }),
    ev({ type: 'CARD', detail: 'SECOND_YELLOW', detailRaw: 'Second Yellow card', comment: 'Foul', minute: 74, side: 'away', player: A(4).name, playerPid: A(4).providerId }),
    ev({ type: 'GOAL', detail: 'PENALTY_GOAL', detailRaw: 'Penalty', minute: 81, side: 'home', player: H(9).name, playerPid: H(9).providerId }),
    ev({ type: 'SUBST', detail: 'SUBST_IN_OUT', detailRaw: 'Substitution 3', minute: 90, extra: 2, side: 'home', player: H(18).name, playerPid: H(18).providerId, assist: H(10).name }),
  ];
  return {
    events,
    stats: {
      possession: [58, 42],
      total_shots: [15, 7],
      shots_on_target: [6, 3],
      corners: [7, 3],
      fouls: [11, 14],
    },
    xg: [1.9, 0.7],
    lineups: true,
    playerStats: true,
    playerRatings: true,
    finalStatus: 'FT',
  };
}
