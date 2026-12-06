import { config } from '../config.js';
import { query } from '../db/pool.js';
import { HttpError } from '../util/log.js';
import { foldVi } from '../util/text.js';
import { AnalysisInput, buildAnalysisInput } from './input.js';
import { llmConfigured, takeLlmBudget } from './llm.js';
import { minuteText, numbersInInput } from './templates.js';

/**
 * FR12 — hỏi đáp thống kê của trận đang chọn.
 *  - Trả lời CHỈ dựa trên dữ liệu đã đồng bộ, kèm phiên bản và thời điểm cập nhật.
 *  - Không đủ dữ liệu → trả lời "chưa đủ thông tin", không tự bổ sung sự kiện ngoài nguồn.
 *  - Bộ quy tắc tiếng Việt xử lý các câu hỏi thường gặp (không cần AI); câu khác mới dùng LLM nếu có cấu hình.
 */

export interface QaResult {
  question: string;
  answer: string;
  source: 'rules' | 'ai' | 'none';
  insufficient: boolean;
  dataVersion: number;
  dataUpdatedAt: string | null;
  suggestions: string[];
}

export const QA_SUGGESTIONS = [
  'Đội nào tạo nhiều cơ hội hơn?',
  'xG này có ý nghĩa gì?',
  'Đội nào kiểm soát bóng nhiều hơn?',
  'Ai đã ghi bàn?',
  'Có bao nhiêu thẻ phạt?',
  'Có tình huống VAR nào không?',
];

interface Ctx {
  input: AnalysisInput;
  events: { type: string; detail: string; detail_raw: string | null; minute: number; extra_minute: number | null; side: 'home' | 'away'; player_name: string | null; assist_name: string | null }[];
}

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const n = (v: number) => nf.format(v);

function pair(ctx: Ctx, key: string): [number, number] | null {
  const s = ctx.input.stats.find((x) => x.key === key);
  return s && s.home !== null && s.away !== null ? [s.home, s.away] : null;
}

function leader(p: [number, number], min: number): 'home' | 'away' | null {
  if (p[0] - p[1] >= min) return 'home';
  if (p[1] - p[0] >= min) return 'away';
  return null;
}

type Rule = { text: string; insufficient?: boolean } | null;

const NOT_STARTED = 'Trận đấu chưa bắt đầu nên chưa có số liệu để trả lời.';
const NO_STATS = 'Chưa đủ thông tin: nguồn dữ liệu chưa cung cấp chỉ số này cho trận.';

export function ruleAnswer(q: string, ctx: Ctx): Rule {
  const { input } = ctx;
  const A = input.home;
  const B = input.away;
  const name = (side: 'home' | 'away') => (side === 'home' ? A : B);
  const started = input.status.group === 'live' || input.status.group === 'finished';
  const has = (re: RegExp) => re.test(q);

  // Không dự đoán, không đưa xác suất (FR12, FR13)
  if (has(/(se thang|du doan|xac suat|ty le thang|ti le thang|kha nang thang|co thang khong|ai thang|keo)/)) {
    return {
      text: 'Hỏi đáp chỉ dựa trên số liệu đã ghi nhận của trận, không dự đoán kết quả hay đưa xác suất thắng. Bạn có thể xem phần "Nhận định trước trận".',
    };
  }

  // Định nghĩa chỉ số (không cần dữ liệu trận)
  const askDefinition = has(/(la gi|nghia|y nghia|hieu the nao|la sao|giai thich|nghia la)/);
  if (askDefinition && has(/(xg|ban thang ky vong|expected goal)/)) {
    const xg = pair(ctx, 'expected_goals');
    let text =
      'xG (bàn thắng kỳ vọng) là tổng khả năng thành bàn của các cơ hội mà một đội tạo ra, theo mô hình của nguồn dữ liệu. ' +
      'Mỗi cú sút được ước lượng từ 0 đến 1 dựa trên vị trí, góc sút, tình huống… xG không phải xác suất thắng trận.';
    if (xg) {
      const l = leader(xg, 0.3);
      text += ` Trong trận này: ${A} ${n(xg[0])} – ${B} ${n(xg[1])}`;
      text += l ? `, tức là ${name(l)} tạo ra các cơ hội có tổng chất lượng cao hơn.` : ', tổng chất lượng cơ hội của hai đội khá gần nhau.';
    } else if (started) {
      text += ' Nguồn dữ liệu chưa cung cấp xG cho trận này.';
    }
    return { text };
  }
  if (askDefinition && has(/kiem soat|cam bong/)) {
    return { text: 'Kiểm soát bóng là tỉ lệ thời gian (hoặc số đường chuyền, tùy cách tính của nguồn) mà mỗi đội giữ bóng; tổng hai đội là 100%. Kiểm soát bóng nhiều không đồng nghĩa với tạo ra nhiều cơ hội.' };
  }
  if (askDefinition && has(/trung dich/)) {
    return { text: 'Sút trúng đích là cú sút đi vào khung thành hoặc sẽ vào nếu không bị thủ môn/cầu thủ cuối cùng cản phá; bàn thắng cũng được tính.' };
  }

  // Các câu hỏi cần số liệu trận
  const statQuestion = has(/(co hoi|nguy hiem|tan cong|chat luong|kiem soat|cam bong|giu bong|\bsut\b|cu sut|dut diem|phat goc|pham loi|the vang|the do|the phat|bao nhieu the|nhan the|ghi ban|ban thang|ty so|ti so|bao nhieu ban|may ban|thay nguoi|\bvar\b|ap dao|lam chu|choi tot|tot hon|vuot troi|the nao|tom tat)/);
  if (statQuestion && !started) return { text: NOT_STARTED, insufficient: true };

  if (has(/(co hoi|nguy hiem|tan cong|chat luong)/)) {
    const xg = pair(ctx, 'expected_goals');
    const on = pair(ctx, 'shots_on_target');
    const shots = pair(ctx, 'total_shots');
    if (!xg && !on && !shots) return { text: NO_STATS, insufficient: true };
    const l = (xg && leader(xg, 0.3)) || (on && leader(on, 2)) || (shots && leader(shots, 3)) || null;
    const parts = [
      xg ? `xG ${n(xg[0])} so với ${n(xg[1])}` : null,
      on ? `sút trúng đích ${on[0]} so với ${on[1]}` : null,
      shots ? `tổng cú sút ${shots[0]} so với ${shots[1]}` : null,
    ].filter(Boolean);
    const head = l ? `Theo số liệu, ${name(l)} tạo ra nhiều cơ hội hơn` : 'Theo số liệu, hai đội tạo ra số cơ hội khá tương đương';
    return { text: `${head} (${A} – ${B}: ${parts.join('; ')}).${xg ? '' : ' Nguồn chưa cung cấp xG nên chỉ dựa trên số cú sút.'}` };
  }

  if (has(/(kiem soat|cam bong|giu bong)/)) {
    const p = pair(ctx, 'possession');
    if (!p) return { text: NO_STATS, insufficient: true };
    const l = leader(p, 6);
    return { text: `${A} kiểm soát bóng ${p[0]}%, ${B} ${p[1]}%.${l ? ` ${name(l)} cầm bóng nhiều hơn.` : ' Hai đội khá cân bằng.'}` };
  }

  if (has(/(\bsut\b|cu sut|dut diem)/)) {
    const s = pair(ctx, 'total_shots');
    const o = pair(ctx, 'shots_on_target');
    if (!s && !o) return { text: NO_STATS, insufficient: true };
    const side = (i: 0 | 1) => `${s ? `${s[i]} cú sút` : 'chưa có dữ liệu tổng cú sút'}${o ? ` (${o[i]} trúng đích)` : ''}`;
    return { text: `${A}: ${side(0)}; ${B}: ${side(1)}.` };
  }

  if (has(/phat goc/)) {
    const p = pair(ctx, 'corners');
    return p ? { text: `Phạt góc: ${A} ${p[0]} – ${B} ${p[1]}.` } : { text: NO_STATS, insufficient: true };
  }

  if (has(/pham loi/)) {
    const p = pair(ctx, 'fouls');
    return p ? { text: `Phạm lỗi: ${A} ${p[0]} – ${B} ${p[1]}.` } : { text: NO_STATS, insufficient: true };
  }

  if (has(/(the vang|the do|the phat|bao nhieu the|nhan the)/)) {
    const cards = ctx.events.filter((e) => e.type === 'CARD');
    if (!cards.length) {
      const y = pair(ctx, 'yellow_cards');
      const r = pair(ctx, 'red_cards');
      if (y || r) return { text: `Thẻ vàng: ${A} ${y?.[0] ?? '—'} – ${B} ${y?.[1] ?? '—'}; thẻ đỏ: ${A} ${r?.[0] ?? '—'} – ${B} ${r?.[1] ?? '—'}.` };
      return { text: 'Nguồn dữ liệu chưa ghi nhận thẻ phạt nào trong trận.' };
    }
    const fmt = (e: Ctx['events'][number]) =>
      `${e.player_name ?? 'chưa rõ cầu thủ'} (${name(e.side)}, ${minuteText(e.minute, e.extra_minute)}${e.detail === 'SECOND_YELLOW' ? ', thẻ vàng thứ hai' : ''})`;
    const yellow = cards.filter((e) => e.detail === 'YELLOW');
    const red = cards.filter((e) => e.detail === 'RED' || e.detail === 'SECOND_YELLOW');
    const parts = [`${cards.length} thẻ phạt`];
    if (yellow.length) parts.push(`thẻ vàng: ${yellow.map(fmt).join(', ')}`);
    if (red.length) parts.push(`thẻ đỏ: ${red.map(fmt).join(', ')}`);
    return { text: `Trận đấu có ${parts.join('; ')}.` };
  }

  if (has(/(ghi ban|ban thang|ty so|ti so|bao nhieu ban|may ban)/)) {
    const score = `${A} ${input.score.home ?? 0}-${input.score.away ?? 0} ${B}`;
    if (!input.goals.length) return { text: `Tỉ số hiện tại: ${score}. Chưa có bàn thắng nào.` };
    const list = input.goals
      .map((g) => `${g.player ?? 'chưa rõ cầu thủ'} (${name(g.side)}, ${minuteText(g.minute, g.extra)}${g.detail === 'PENALTY_GOAL' ? ', phạt đền' : g.detail === 'OWN_GOAL' ? ', phản lưới nhà' : ''})`)
      .join(', ');
    return { text: `Tỉ số hiện tại: ${score}. Bàn thắng: ${list}.` };
  }

  if (has(/thay nguoi/)) {
    const subs = ctx.events.filter((e) => e.type === 'SUBST');
    if (!subs.length) return { text: 'Nguồn dữ liệu chưa ghi nhận lượt thay người nào.' };
    return {
      text: `Có ${subs.length} lượt thay người: ${subs
        .map((e) => (e.detail === 'SUBST_IN_OUT' ? `${e.player_name} vào thay ${e.assist_name} (${name(e.side)}, ${minuteText(e.minute, e.extra_minute)})` : `${e.player_name} ⇄ ${e.assist_name} (${name(e.side)}, ${minuteText(e.minute, e.extra_minute)})`))
        .join('; ')}.`,
    };
  }

  if (has(/\bvar\b/)) {
    const vars = ctx.events.filter((e) => e.type === 'VAR');
    if (!vars.length) return { text: 'Nguồn dữ liệu chưa ghi nhận tình huống VAR nào trong trận.' };
    return {
      text: `Nguồn dữ liệu ghi nhận ${vars.length} tình huống VAR: ${vars
        .map((e) => `phút ${minuteText(e.minute, e.extra_minute)} — ${e.detail_raw ?? 'không rõ nội dung'} (theo nguồn)`)
        .join('; ')}.`,
    };
  }

  if (has(/(ap dao|lam chu|choi tot|tot hon|vuot troi|the nao|tom tat)/)) {
    const p = pair(ctx, 'possession');
    const s = pair(ctx, 'total_shots');
    const xg = pair(ctx, 'expected_goals');
    if (!p && !s && !xg) return { text: NO_STATS, insufficient: true };
    const parts = [
      p ? `kiểm soát bóng ${p[0]}% – ${p[1]}%` : null,
      s ? `cú sút ${s[0]} – ${s[1]}` : null,
      xg ? `xG ${n(xg[0])} – ${n(xg[1])}` : null,
    ].filter(Boolean);
    return {
      text: `Tỉ số ${A} ${input.score.home ?? 0}-${input.score.away ?? 0} ${B}. Số liệu (${A} – ${B}): ${parts.join('; ')}. Đây là mô tả số liệu, không khẳng định đội nào chơi hay hơn.`,
    };
  }

  return null;
}

const QA_PROMPT = `Bạn trả lời câu hỏi của người hâm mộ về MỘT trận bóng đá, bằng tiếng Việt, 1–3 câu.
Quy tắc bắt buộc:
- Chỉ dùng dữ liệu JSON được cung cấp. Không thêm sự kiện, cầu thủ, lý do hay con số nào khác.
- Không dự đoán kết quả, không đưa xác suất thắng.
- Giá trị null là "chưa có dữ liệu", không phải 0.
- Nếu dữ liệu không đủ để trả lời, chỉ trả về đúng chuỗi: CHUA_DU_THONG_TIN`;

async function llmAnswer(question: string, ctx: Ctx, fetchImpl: typeof fetch): Promise<Rule> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.llm.timeoutMs);
  try {
    const res = await fetchImpl(`${config.llm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.apiKey}` },
      body: JSON.stringify({
        model: config.llm.model,
        temperature: 0.2,
        max_tokens: 250,
        messages: [
          { role: 'system', content: QA_PROMPT },
          { role: 'user', content: `Dữ liệu trận: ${JSON.stringify({ ...ctx.input, provider: undefined, events: ctx.events })}\n\nCâu hỏi: ${question}` },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    const content = String(body?.choices?.[0]?.message?.content ?? '').trim();
    if (!content) return null;
    if (content.includes('CHUA_DU_THONG_TIN')) return { text: 'Chưa đủ thông tin để trả lời câu hỏi này từ dữ liệu trận đã đồng bộ.', insufficient: true };
    const allowed = numbersInInput(ctx.input);
    ctx.events.forEach((e) => {
      allowed.add(String(e.minute));
      if (e.extra_minute) allowed.add(`${e.minute}+${e.extra_minute}`);
    });
    const unknown = (content.match(/\d+(?:[.,]\d+)?(?:\+\d+)?/g) ?? []).filter((x) => !allowed.has(x) && !allowed.has(x.replace(',', '.')));
    if (unknown.length) return null; // AI đưa số liệu ngoài dữ liệu → bỏ
    return { text: content };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function answerQuestion(fixtureId: number, question: string, userId: number | null, fetchImpl: typeof fetch = fetch): Promise<QaResult> {
  const input = await buildAnalysisInput(fixtureId, 'checkpoint', 0);
  if (!input) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  const events = await query<any>(
    `SELECT e.type, e.detail, e.detail_raw, e.minute, e.extra_minute, e.player_name, e.assist_name,
       CASE WHEN e.team_id = f.away_team_id THEN 'away' ELSE 'home' END AS side
     FROM match_events e JOIN fixtures f ON f.id = e.fixture_id
     WHERE e.fixture_id = $1 AND e.status = 'active' ORDER BY e.minute, COALESCE(e.extra_minute, 0), e.id`,
    [fixtureId],
  );
  const ctx: Ctx = { input, events };
  let source: QaResult['source'] = 'rules';
  let r = ruleAnswer(foldVi(question), ctx);
  if (!r && llmConfigured() && takeLlmBudget()) {
    r = await llmAnswer(question, ctx, fetchImpl);
    source = 'ai';
  }
  if (!r) {
    r = { text: 'Chưa đủ thông tin để trả lời câu hỏi này từ dữ liệu trận đã đồng bộ. Bạn có thể thử một trong các câu hỏi gợi ý.', insufficient: true };
    source = 'none';
  }
  await query(
    `INSERT INTO stat_questions (fixture_id, user_id, question, answer, source, data_version) VALUES ($1,$2,$3,$4,$5,$6)`,
    [fixtureId, userId, question, r.text, source, input.dataVersion],
  );
  return {
    question,
    answer: r.text,
    source,
    insufficient: !!r.insufficient,
    dataVersion: input.dataVersion,
    dataUpdatedAt: input.dataUpdatedAt,
    suggestions: r.insufficient ? QA_SUGGESTIONS : [],
  };
}
