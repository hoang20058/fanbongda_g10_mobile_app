import { AnalysisInput } from './input.js';

/**
 * Tóm tắt theo mẫu câu (FR11) — luôn có, kể cả khi không cấu hình AI hoặc AI lỗi/quá hạn chờ.
 * Chỉ mô tả số liệu; không suy diễn nguyên nhân, không đưa xác suất thắng.
 */

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const n = (v: number) => nf.format(v);

export function minuteText(minute: number, extra: number | null) {
  return extra ? `${minute}+${extra}'` : `${minute}'`;
}

function teamName(input: AnalysisInput, side: 'home' | 'away') {
  return side === 'home' ? input.home : input.away;
}

function stat(input: AnalysisInput, key: string): [number, number] | null {
  const s = input.stats.find((x) => x.key === key);
  if (!s || s.home === null || s.away === null) return null;
  return [s.home, s.away];
}

function leader(pair: [number, number], minDiff: number): 'home' | 'away' | null {
  if (pair[0] - pair[1] >= minDiff) return 'home';
  if (pair[1] - pair[0] >= minDiff) return 'away';
  return null;
}

function scoreSentence(input: AnalysisInput): string {
  const { home: A, away: B } = input;
  const h = input.score.home ?? 0;
  const a = input.score.away ?? 0;
  if (input.kind === 'halftime') {
    if (h === a) return `Hết hiệp một, ${A} và ${B} tạm hòa ${h}-${a}.`;
    return h > a ? `Hết hiệp một, ${A} tạm dẫn ${B} ${h}-${a}.` : `Hết hiệp một, ${B} tạm dẫn trên sân của ${A} với tỉ số ${a}-${h}.`;
  }
  if (input.kind === 'checkpoint') {
    return `Sau ${input.checkpoint} phút, tỉ số là ${A} ${h}-${a} ${B}.`;
  }
  if (input.status.code === 'PEN') {
    return `Sau 120 phút, ${A} và ${B} hòa ${h}-${a}; trận đấu được phân định bằng loạt sút luân lưu.`;
  }
  const suffix = input.status.code === 'AET' ? ' sau hiệp phụ' : '';
  if (h === a) return `Kết thúc trận, ${A} và ${B} hòa ${h}-${a}${suffix}.`;
  return h > a ? `Kết thúc trận, ${A} thắng ${B} ${h}-${a}${suffix}.` : `Kết thúc trận, ${B} thắng ${A} ${a}-${h} trên sân khách${suffix}.`;
}

function goalsSentence(input: AnalysisInput): string | null {
  if (!input.goals.length) return null;
  const parts: string[] = [];
  for (const side of ['home', 'away'] as const) {
    // Bàn phản lưới được tính cho đội đối diện
    const list = input.goals.filter((g) => (g.detail === 'OWN_GOAL' ? g.side !== side : g.side === side));
    if (!list.length) continue;
    const items = list.map((g) => {
      const who = g.player ?? 'Chưa rõ cầu thủ';
      const note = g.detail === 'PENALTY_GOAL' ? ', phạt đền' : g.detail === 'OWN_GOAL' ? ', phản lưới nhà' : '';
      return `${who} (${minuteText(g.minute, g.extra)}${note})`;
    });
    parts.push(`${teamName(input, side)}: ${items.join(', ')}`);
  }
  return parts.length ? `Ghi bàn — ${parts.join('; ')}.` : null;
}

function redCardSentence(input: AnalysisInput): string | null {
  if (!input.redCards.length) return null;
  return input.redCards
    .map((r) => `${teamName(input, r.side)} phải chơi thiếu người từ phút ${minuteText(r.minute, r.extra)} sau thẻ đỏ của ${r.player ?? 'một cầu thủ'}.`)
    .join(' ');
}

function statSentences(input: AnalysisInput): string[] {
  if (!input.statsAvailable) return ['Nguồn dữ liệu chưa cung cấp thống kê cho trận này.'];
  const out: string[] = [];
  const pos = stat(input, 'possession');
  const shots = stat(input, 'total_shots');
  const onT = stat(input, 'shots_on_target');
  const xg = stat(input, 'expected_goals');

  const posLeader = pos ? leader(pos, 6) : null;
  const shotLeader = shots ? leader(shots, 2) : null;
  const xgLeader = xg ? leader(xg, 0.3) : null;

  if (posLeader && posLeader === shotLeader && posLeader === xgLeader) {
    // Câu tổng hợp đúng tinh thần ví dụ ở mục 3 của đặc tả
    out.push(
      `${teamName(input, posLeader)} kiểm soát bóng nhiều hơn, tung ra nhiều cú sút hơn và có tổng chất lượng cơ hội cao hơn theo chỉ số xG ` +
        `(kiểm soát bóng ${pos![0]}% – ${pos![1]}%, cú sút ${shots![0]} – ${shots![1]}, xG ${n(xg![0])} – ${n(xg![1])}).`,
    );
  } else {
    if (pos) {
      out.push(
        posLeader
          ? `${teamName(input, posLeader)} kiểm soát bóng nhiều hơn (${pos[0]}% so với ${pos[1]}%).`
          : `Hai đội kiểm soát bóng khá cân bằng (${pos[0]}% – ${pos[1]}%).`,
      );
    }
    if (shots) {
      const tail = onT ? `, trong đó ${onT[0]} và ${onT[1]} cú trúng đích` : '';
      out.push(
        shotLeader
          ? `${teamName(input, shotLeader)} dứt điểm nhiều hơn: ${shots[0]} cú sút so với ${shots[1]}${tail}.`
          : `Số cú sút của hai đội tương đương (${shots[0]} – ${shots[1]}${tail}).`,
      );
    }
    if (xg) {
      out.push(
        xgLeader
          ? `Theo chỉ số xG, ${teamName(input, xgLeader)} tạo ra các cơ hội có tổng chất lượng cao hơn (${n(xg[0])} so với ${n(xg[1])}).`
          : `Tổng chất lượng cơ hội theo xG của hai đội gần nhau (${n(xg[0])} – ${n(xg[1])}).`,
      );
    }
  }
  if (xg) out.push('xG là số bàn thắng kỳ vọng từ các cơ hội theo mô hình của nguồn dữ liệu, không phải xác suất thắng trận.');

  // Đối chiếu tỉ số với số cú sút — chỉ nêu số liệu, không suy diễn nguyên nhân
  if (input.kind === 'fulltime' && shots && input.score.home !== null && input.score.away !== null && input.score.home !== input.score.away) {
    const winner = input.score.home > input.score.away ? 'home' : 'away';
    const wShots = winner === 'home' ? shots[0] : shots[1];
    const lShots = winner === 'home' ? shots[1] : shots[0];
    if (wShots < lShots) out.push(`${teamName(input, winner)} giành chiến thắng dù có ít cú sút hơn (${wShots} so với ${lShots}).`);
  }

  const corners = stat(input, 'corners');
  if (corners) {
    const l = leader(corners, 4);
    if (l) out.push(`${teamName(input, l)} được hưởng nhiều phạt góc hơn (${corners[0]} – ${corners[1]}).`);
  }
  const fouls = stat(input, 'fouls');
  if (fouls) {
    const l = leader(fouls, 4);
    if (l) out.push(`${teamName(input, l)} phạm lỗi nhiều hơn (${fouls[0]} – ${fouls[1]}).`);
  }

  const labels: Record<string, string> = {
    possession: 'kiểm soát bóng',
    total_shots: 'tổng cú sút',
    shots_on_target: 'sút trúng đích',
    corners: 'phạt góc',
    fouls: 'phạm lỗi',
  };
  const missing = input.stats.filter((s) => labels[s.key] && (s.home === null || s.away === null)).map((s) => labels[s.key]);
  if (missing.length) out.push(`Chưa có dữ liệu về ${missing.join(', ')}.`);
  return out;
}

export function renderTemplate(input: AnalysisInput): string {
  return [scoreSentence(input), goalsSentence(input), redCardSentence(input), ...statSentences(input)].filter(Boolean).join(' ');
}

/** Tập số xuất hiện trong dữ liệu đầu vào — dùng để kiểm tra AI không bịa số liệu. */
export function numbersInInput(input: AnalysisInput): Set<string> {
  const set = new Set<string>(['1', '2', '45', '90', '120']);
  const add = (v: number | null | undefined) => {
    if (v === null || v === undefined) return;
    set.add(String(v));
    set.add(String(v).replace('.', ','));
    set.add(n(v));
  };
  Object.values(input.score).forEach(add);
  add(input.status.elapsed);
  add(input.checkpoint);
  input.stats.forEach((s) => {
    add(s.home);
    add(s.away);
    if (s.home !== null && s.away !== null) add(Math.round(Math.abs(s.home - s.away) * 100) / 100);
  });
  input.goals.forEach((g) => {
    add(g.minute);
    add(g.extra);
    if (g.extra) set.add(`${g.minute}+${g.extra}`);
  });
  input.redCards.forEach((r) => {
    add(r.minute);
    add(r.extra);
  });
  return set;
}
