import { query, queryOne, tx } from '../db/pool.js';
import { HttpError, log } from '../util/log.js';
import { gateway } from '../ws/gateway.js';

/**
 * FR15 — phòng thảo luận theo trận và live reaction.
 *  - Tin nhắn được LƯU TRƯỚC rồi mới phát tới phòng (WebSocket).
 *  - Giới hạn độ dài và tần suất gửi theo người dùng (NFR06).
 *  - Báo cáo tin nhắn; đủ 3 người báo cáo thì tự ẩn, quản trị viên có thể ẩn/hiện lại.
 *  - Reaction được gộp trong khung 3 giây rồi mới ghi và phát, tránh quá tải khi có bàn thắng.
 */

export const MAX_MESSAGE_LENGTH = 300;
export const AUTO_HIDE_REPORTS = 3;
export const REACTIONS = ['⚽', '🔥', '👏', '😮', '😢', '😡'] as const;

const RATE = { minIntervalMs: 2000, windowMs: 60_000, maxPerWindow: 10 };

export interface ChatMessageDTO {
  id: number;
  fixtureId: number;
  user: { id: number; displayName: string };
  content: string | null;
  hidden: boolean;
  createdAt: string;
}

function toDTO(r: any): ChatMessageDTO {
  const hidden = r.status === 'hidden';
  return {
    id: r.id,
    fixtureId: r.fixture_id,
    user: { id: r.user_id, displayName: r.display_name },
    content: hidden ? null : r.content,
    hidden,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function listMessages(fixtureId: number, beforeId: number | null, limit: number) {
  const rows = await query<any>(
    `SELECT m.*, u.display_name FROM chat_messages m JOIN users u ON u.id = m.user_id
     WHERE m.fixture_id = $1 AND ($2::bigint IS NULL OR m.id < $2)
     ORDER BY m.id DESC LIMIT $3`,
    [fixtureId, beforeId, limit + 1],
  );
  return { items: rows.slice(0, limit).map(toDTO), hasMore: rows.length > limit };
}

/** Bỏ ký tự điều khiển, gộp khoảng trắng; nội dung rỗng sau khi làm sạch bị từ chối. */
export function sanitize(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
}

export async function postMessage(fixtureId: number, userId: number, raw: string): Promise<ChatMessageDTO> {
  const content = sanitize(raw);
  if (!content) throw new HttpError(400, 'empty', 'Tin nhắn không được để trống');
  if ([...content].length > MAX_MESSAGE_LENGTH) throw new HttpError(400, 'too_long', `Tin nhắn tối đa ${MAX_MESSAGE_LENGTH} ký tự`);
  const fx = await queryOne('SELECT 1 FROM fixtures WHERE id = $1', [fixtureId]);
  if (!fx) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');

  const row = await tx(async (c) => {
    // Khóa theo người dùng để kiểm tra tần suất chính xác khi gửi liên tiếp
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`chat:${userId}`]);
    const recent = await queryOne<{ n: number; last: Date | null }>(
      `SELECT count(*)::int AS n, max(created_at) AS last FROM chat_messages
       WHERE user_id = $1 AND created_at > now() - ($2::int * interval '1 millisecond')`,
      [userId, RATE.windowMs],
      c,
    );
    if (recent?.last && Date.now() - new Date(recent.last).getTime() < RATE.minIntervalMs) {
      throw new HttpError(429, 'chat_too_fast', 'Bạn gửi tin nhắn quá nhanh, vui lòng chờ vài giây');
    }
    if ((recent?.n ?? 0) >= RATE.maxPerWindow) {
      throw new HttpError(429, 'chat_rate_limited', `Tối đa ${RATE.maxPerWindow} tin nhắn mỗi phút`);
    }
    return queryOne<any>(
      `WITH ins AS (INSERT INTO chat_messages (fixture_id, user_id, content) VALUES ($1,$2,$3) RETURNING *)
       SELECT ins.*, u.display_name FROM ins JOIN users u ON u.id = ins.user_id`,
      [fixtureId, userId, content],
      c,
    );
  });
  const dto = toDTO(row);
  gateway.broadcastToFixture(fixtureId, { type: 'chat_message', fixtureId, message: dto });
  return dto;
}

export async function reportMessage(messageId: number, reporterId: number, reason: 'spam' | 'offensive' | 'other', note: string | null) {
  const m = await queryOne<any>('SELECT * FROM chat_messages WHERE id = $1', [messageId]);
  if (!m) throw new HttpError(404, 'not_found', 'Không tìm thấy tin nhắn');
  if (m.user_id === reporterId) throw new HttpError(400, 'own_message', 'Bạn không thể báo cáo tin nhắn của chính mình');
  await query(
    `INSERT INTO message_reports (message_id, reporter_id, reason, note) VALUES ($1,$2,$3,$4)
     ON CONFLICT (message_id, reporter_id) DO NOTHING`,
    [messageId, reporterId, reason, note],
  );
  const open = await queryOne<{ n: number }>(`SELECT count(DISTINCT reporter_id)::int AS n FROM message_reports WHERE message_id = $1 AND status = 'open'`, [messageId]);
  if (m.status === 'visible' && (open?.n ?? 0) >= AUTO_HIDE_REPORTS) {
    await setHidden(messageId, true, 'Bị nhiều người dùng báo cáo');
  }
}

export async function setHidden(messageId: number, hidden: boolean, reason: string | null) {
  const row = await queryOne<any>(
    `UPDATE chat_messages SET status = $2, hidden_reason = $3, hidden_at = CASE WHEN $2 = 'hidden' THEN now() ELSE NULL END
     WHERE id = $1 RETURNING *`,
    [messageId, hidden ? 'hidden' : 'visible', hidden ? reason : null],
  );
  if (!row) throw new HttpError(404, 'not_found', 'Không tìm thấy tin nhắn');
  const full = await queryOne<any>('SELECT m.*, u.display_name FROM chat_messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1', [messageId]);
  gateway.broadcastToFixture(row.fixture_id, { type: hidden ? 'chat_hidden' : 'chat_restored', fixtureId: row.fixture_id, message: toDTO(full) });
}

export async function openReports() {
  return query<any>(
    `SELECT m.id AS message_id, m.fixture_id, m.content, m.status, m.created_at, u.display_name AS author,
       count(r.id)::int AS reports, array_agg(DISTINCT r.reason) AS reasons, max(r.created_at) AS last_report
     FROM message_reports r JOIN chat_messages m ON m.id = r.message_id JOIN users u ON u.id = m.user_id
     WHERE r.status = 'open' GROUP BY m.id, u.display_name ORDER BY last_report DESC LIMIT 100`,
  );
}

export async function resolveReports(messageId: number) {
  await query(`UPDATE message_reports SET status = 'resolved' WHERE message_id = $1 AND status = 'open'`, [messageId]);
}

// ------------------------------------------------------------------ reaction gộp theo khung thời gian
const pending = new Map<number, Map<string, number>>();
const perUser = new Map<number, number[]>();
let flushTimer: NodeJS.Timeout | null = null;

export function addReaction(fixtureId: number, userId: number, emoji: string) {
  if (!(REACTIONS as readonly string[]).includes(emoji)) throw new HttpError(400, 'bad_emoji', 'Biểu tượng cảm xúc không hợp lệ');
  const now = Date.now();
  const hits = (perUser.get(userId) ?? []).filter((t) => now - t < 10_000);
  if (hits.length >= 20) throw new HttpError(429, 'reaction_rate_limited', 'Bạn thả cảm xúc quá nhanh');
  hits.push(now);
  perUser.set(userId, hits);
  const m = pending.get(fixtureId) ?? new Map<string, number>();
  m.set(emoji, (m.get(emoji) ?? 0) + 1);
  pending.set(fixtureId, m);
}

export async function flushReactions(now = new Date()) {
  if (!pending.size) return;
  const bucket = new Date(Math.floor(now.getTime() / 10_000) * 10_000);
  const batch = [...pending.entries()];
  pending.clear();
  for (const [fixtureId, counts] of batch) {
    for (const [emoji, n] of counts) {
      await query(
        `INSERT INTO reaction_aggregates (fixture_id, bucket_start, emoji, count) VALUES ($1,$2,$3,$4)
         ON CONFLICT (fixture_id, bucket_start, emoji) DO UPDATE SET count = reaction_aggregates.count + EXCLUDED.count`,
        [fixtureId, bucket, emoji, n],
      );
    }
    gateway.broadcastToFixture(fixtureId, {
      type: 'reactions',
      fixtureId,
      delta: Object.fromEntries(counts),
      totals: await reactionTotals(fixtureId),
    });
  }
}

export async function reactionTotals(fixtureId: number): Promise<Record<string, number>> {
  const rows = await query<{ emoji: string; n: number }>(
    'SELECT emoji, SUM(count)::int AS n FROM reaction_aggregates WHERE fixture_id = $1 GROUP BY emoji',
    [fixtureId],
  );
  const out: Record<string, number> = {};
  for (const e of REACTIONS) out[e] = 0;
  for (const r of rows) out[r.emoji] = r.n;
  return out;
}

export function startReactionFlusher() {
  if (flushTimer) return;
  flushTimer = setInterval(() => flushReactions().catch((e) => log.error('chat', 'Ghi reaction lỗi', e)), 3000);
}

export function stopReactionFlusher() {
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = null;
}
