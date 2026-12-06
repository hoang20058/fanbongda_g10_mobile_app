import type { NEvent, NPlayerHeatmap, NShot } from '../types.js';
import { mulberry32, ReplayTeam, Rng } from './world.js';

/**
 * Dữ liệu tọa độ MẪU cho chế độ phát lại (P2 — FR19/FR20).
 * Đặc tả FR19: "Dữ liệu mẫu chỉ dùng trong chế độ demo có nhãn rõ ràng" — nguồn này luôn khai báo
 * coordinatesLabel = "Dữ liệu mẫu…" và ứng dụng hiển thị nhãn đó trên mọi biểu đồ.
 *
 * Bản đồ cú sút KHÔNG được vẽ từ số tổng: danh sách cú sút được sinh trước (xác định theo seed), còn
 * thống kê "Tổng cú sút"/"Sút trúng đích" và số cú sút của từng cầu thủ được đếm lại từ chính danh sách này,
 * nên bản đồ, bảng thống kê và tỉ số luôn khớp nhau ở mọi thời điểm của trận.
 */

export const T_FULL = 98;
export const HEAT_COLS = 12;
export const HEAT_ROWS = 8;

type Side = 'home' | 'away';

/** Phần kịch bản cần cho việc xác định cầu thủ đang trên sân. */
export interface VisualScriptEvent {
  type: string;
  detail: string;
  minute: number;
  extra?: number | null;
  side: Side;
  player: string | null;
  playerPid?: string | null;
  assist?: string | null;
  removeT?: number;
}

export function toT(minute: number, extra?: number | null): number {
  const e = extra ?? 0;
  return minute <= 45 ? minute - 1 + e : 50 + (minute - 46) + e;
}

/** Ngược của toT: thời điểm phát lại → phút thi đấu hiển thị. */
export function minuteOfT(t: number): [number, number | null] {
  if (t < 44) return [Math.floor(t) + 1, null];
  if (t < 45) return [45, null];
  if (t < 50) return [45, Math.max(1, Math.min(2, Math.floor(t - 44)))];
  if (t < 94) return [46 + Math.floor(t - 50), null];
  if (t < 95) return [90, null];
  return [90, Math.max(1, Math.min(4, Math.floor(t - 94)))];
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function gauss(rng: Rng): number {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Bàn thắng do cầu thủ của đội ghi (không tính phản lưới, penalty hỏng) — mỗi bàn là một cú sút thành bàn. */
export const isScorerGoal = (detail: string) => detail === 'NORMAL_GOAL' || detail === 'PENALTY_GOAL';

/** Số cú sút không thành bàn cần sinh để tổng cuối trận khớp số liệu kịch bản. */
export function shotPlan(totalShots: number, onTarget: number, scriptScorerGoals: number) {
  const on = Math.max(onTarget, scriptScorerGoals);
  return { nonGoalOn: Math.max(0, on - scriptScorerGoals), off: Math.max(0, Math.max(totalShots, on) - on) };
}

/** Cầu thủ đang trên sân tại thời điểm tt (theo kịch bản: thay người, thẻ đỏ). */
function onPitch(team: ReplayTeam, side: Side, script: VisualScriptEvent[], tt: number) {
  const ev = script.filter((e) => e.side === side && e.removeT === undefined && toT(e.minute, e.extra) < tt);
  const subsIn = new Set(ev.filter((e) => e.type === 'SUBST').map((e) => e.player));
  const subsOut = new Set(ev.filter((e) => e.type === 'SUBST').map((e) => e.assist));
  const sentOff = new Set(ev.filter((e) => e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW')).map((e) => e.player));
  return team.squad.filter((p, i) => (i < 11 || subsIn.has(p.name)) && !subsOut.has(p.name) && !sentOff.has(p.name));
}

function pickShooter(rng: Rng, players: ReplayTeam['squad']) {
  const pool: ReplayTeam['squad'] = [];
  for (const p of players) {
    const w = p.lineupPos === 'F' ? 5 : p.lineupPos === 'M' ? 3 : p.lineupPos === 'D' ? 1 : 0;
    for (let i = 0; i < w; i++) pool.push(p);
  }
  return pool.length ? pool[Math.floor(rng() * pool.length)] : null;
}

export interface ShotInput {
  fixtureKey: string;
  side: Side;
  team: ReplayTeam;
  /** Bàn thắng đang có hiệu lực của đội (đã bỏ bản trùng) */
  goals: NEvent[];
  nonGoalOn: number;
  off: number;
  frac: number;
  script: VisualScriptEvent[];
}

/** Danh sách cú sút của một đội tại thời điểm hiện tại (tăng dần theo frac giống thống kê). */
export function buildShots(inp: ShotInput): NShot[] {
  const out: NShot[] = [];
  const goalSeq = new Map<string, number>();
  for (const g of inp.goals) {
    const n = (goalSeq.get(`${g.playerName}|${g.detail}`) ?? 0) + 1;
    goalSeq.set(`${g.playerName}|${g.detail}`, n);
    const rng = mulberry32(hashStr(`${inp.fixtureKey}|goal|${g.playerName}|${g.detail}|${n}`));
    const pen = g.detail === 'PENALTY_GOAL';
    out.push({
      teamProviderId: inp.team.providerId,
      playerProviderId: g.playerProviderId,
      playerName: g.playerName,
      minute: g.minute,
      extraMinute: g.extraMinute,
      x: pen ? 89.5 : round1(82 + rng() * 14),
      y: pen ? 50 : round1(clamp(50 + gauss(rng) * 10, 25, 75)),
      outcome: 'goal',
      situation: pen ? 'penalty' : 'open_play',
    });
  }

  const rng = mulberry32(hashStr(`${inp.fixtureKey}|${inp.side}|shots`));
  const series = (count: number, kind: 'on' | 'off') => {
    const visible = Math.floor(count * inp.frac);
    for (let i = 1; i <= count; i++) {
      // Luôn rút cùng số giá trị ngẫu nhiên cho mỗi cú sút → vị trí ổn định theo thời gian
      const r1 = rng();
      const r2 = gauss(rng);
      const r3 = rng();
      const r4 = rng();
      if (i > visible) continue;
      const tt = (i * T_FULL) / count;
      const [minute, extra] = minuteOfT(Math.min(tt, T_FULL - 0.01));
      const shooter = pickShooter(mulberry32(hashStr(`${inp.fixtureKey}|${inp.side}|${kind}|${i}`)), onPitch(inp.team, inp.side, inp.script, tt));
      const blocked = kind === 'off' && r3 < 0.35;
      out.push({
        teamProviderId: inp.team.providerId,
        playerProviderId: shooter?.providerId ?? null,
        playerName: shooter?.name ?? null,
        minute,
        extraMinute: extra,
        x: round1(kind === 'on' ? 75 + r1 * 20 : blocked ? 68 + r1 * 22 : 62 + r1 * 32),
        y: round1(clamp(50 + r2 * (kind === 'on' ? 12 : blocked ? 16 : 18), 5, 95)),
        outcome: kind === 'on' ? 'saved' : blocked ? 'blocked' : 'off_target',
        situation: r4 < 0.15 ? 'set_piece' : 'open_play',
      });
    }
  };
  series(inp.nonGoalOn, 'on');
  series(inp.off, 'off');
  return out.sort((a, b) => toT(a.minute, a.extraMinute) - toT(b.minute, b.extraMinute));
}

// ------------------------------------------------------------------ heatmap
const X_ANCHOR = { G: 5, D: 27, M: 50, F: 72 } as const;
const SIGMA_X = { G: 3, D: 11, M: 13, F: 12 } as const;

/** Vị trí đứng cơ bản của 11 cầu thủ đá chính theo sơ đồ 4-3-3 (thứ tự trong danh sách). */
function anchors(team: ReplayTeam) {
  const starters = team.squad.slice(0, 11);
  const map = new Map<string, { x: number; y: number; pos: 'G' | 'D' | 'M' | 'F' }>();
  for (const pos of ['G', 'D', 'M', 'F'] as const) {
    const group = starters.filter((p) => p.lineupPos === pos);
    group.forEach((p, k) => {
      const wide = pos === 'D' && (k === 0 || k === group.length - 1);
      map.set(p.name, { x: X_ANCHOR[pos] + (wide ? 6 : 0), y: ((k + 1) / (group.length + 1)) * 100, pos });
    });
  }
  return map;
}

/** Heatmap của các cầu thủ đã ra sân tính tới thời điểm nowT. */
export function buildHeatmaps(fixtureKey: string, team: ReplayTeam, side: Side, script: VisualScriptEvent[], nowT: number): NPlayerHeatmap[] {
  const base = anchors(team);
  const ev = script.filter((e) => e.side === side && e.removeT === undefined);
  const out: NPlayerHeatmap[] = [];
  team.squad.forEach((p, idx) => {
    const subIn = ev.find((e) => e.type === 'SUBST' && e.player === p.name);
    if (idx >= 11 && !subIn) return;
    const subOut = ev.find((e) => e.type === 'SUBST' && e.assist === p.name);
    const red = ev.find((e) => e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW') && e.player === p.name);
    const start = subIn ? toT(subIn.minute, subIn.extra) : 0;
    const end = Math.min(subOut ? toT(subOut.minute, subOut.extra) : T_FULL, red ? toT(red.minute, red.extra) : T_FULL);
    if (start >= nowT) return;
    const anchor = base.get(p.name) ?? (subIn?.assist ? base.get(subIn.assist) : undefined) ?? { x: X_ANCHOR[p.lineupPos], y: 50, pos: p.lineupPos };
    const rng = mulberry32(hashStr(`${fixtureKey}|${side}|heat|${p.name}`));
    const perFull = p.lineupPos === 'G' ? 32 : p.lineupPos === 'D' ? 62 : p.lineupPos === 'M' ? 74 : 46;
    const total = Math.max(1, Math.round(perFull * ((end - start) / T_FULL) * (0.85 + rng() * 0.3)));
    const cells = Array.from({ length: HEAT_ROWS }, () => new Array<number>(HEAT_COLS).fill(0));
    let touches = 0;
    for (let i = 0; i < total; i++) {
      const at = start + rng() * (end - start);
      const gx = gauss(rng);
      const gy = gauss(rng);
      if (at > nowT) continue;
      const x = clamp(anchor.x + gx * SIGMA_X[p.lineupPos], 0, 99.9);
      const y = clamp(anchor.y + gy * (p.lineupPos === 'G' ? 6 : 14), 0, 99.9);
      cells[Math.floor((y / 100) * HEAT_ROWS)][Math.floor((x / 100) * HEAT_COLS)]++;
      touches++;
    }
    if (touches === 0) return;
    out.push({ teamProviderId: team.providerId, playerProviderId: p.providerId, playerName: p.name, cols: HEAT_COLS, rows: HEAT_ROWS, cells });
  });
  return out;
}
