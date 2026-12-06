import { query, queryOne } from '../db/pool.js';
import { HttpError } from '../util/log.js';
import { gateway } from '../ws/gateway.js';
import { AUTO_HIDE_REPORTS, sanitize } from './chat.js';

/**
 * Notion mục 6 — "tính năng đánh giá để người hâm mộ chia sẻ ý kiến cá nhân về trận đấu".
 *  - Mỗi người một đánh giá (1–5 sao + nhận xét ngắn tùy chọn) cho mỗi trận, được sửa hoặc xóa.
 *  - Chỉ mở khi trận đã kết thúc; trận hoãn/hủy không đánh giá.
 *  - Nhận xét được kiểm duyệt như phòng thảo luận: báo cáo, tự ẩn khi đủ 3 người báo cáo, quản trị viên ẩn/hiện.
 *  - Điểm trung bình chỉ tính đánh giá đang hiển thị; chưa có đánh giá → null (không hiển thị 0 — BR02).
 */

export const MAX_REVIEW_LENGTH = 280;

export interface ReviewWindow {
  open: boolean;
  reason: 'open' | 'not_started' | 'in_progress' | 'not_played';
}

export async function reviewWindow(fixtureId: number): Promise<ReviewWindow> {
  const f = await queryOne<{ status_group: string }>('SELECT status_group FROM fixtures WHERE id = $1', [fixtureId]);
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  switch (f.status_group) {
    case 'finished':
      return { open: true, reason: 'open' };
    case 'live':
      return { open: false, reason: 'in_progress' };
    case 'scheduled':
      return { open: false, reason: 'not_started' };
    default:
      return { open: false, reason: 'not_played' };
  }
}

function reviewDTO(r: any, viewerId: number | null) {
  const hidden = r.status === 'hidden';
  const mine = viewerId !== null && Number(r.user_id) === viewerId;
  return {
    id: r.id,
    user: { id: r.user_id, displayName: r.display_name },
    rating: r.rating,
    // Nội dung bị ẩn không trả về cho người khác; tác giả vẫn thấy để biết nhận xét nào bị ẩn
    comment: hidden && !mine ? null : r.comment,
    hidden,
    mine,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function reviewSummary(fixtureId: number) {
  const rows = await query<{ rating: number; n: number }>(
    `SELECT rating, count(*)::int AS n FROM match_reviews WHERE fixture_id = $1 AND status = 'visible' GROUP BY rating`,
    [fixtureId],
  );
  const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  let count = 0;
  let sum = 0;
  for (const r of rows) {
    distribution[String(r.rating)] = r.n;
    count += r.n;
    sum += r.rating * r.n;
  }
  return { count, average: count ? Math.round((sum / count) * 10) / 10 : null, distribution };
}

export async function listReviews(fixtureId: number, viewerId: number | null, beforeId: number | null, limit: number) {
  const window = await reviewWindow(fixtureId);
  const rows = await query<any>(
    `SELECT r.*, u.display_name FROM match_reviews r JOIN users u ON u.id = r.user_id
     WHERE r.fixture_id = $1 AND ($2::bigint IS NULL OR r.id < $2) AND (r.status = 'visible' OR r.user_id = $4)
     ORDER BY r.id DESC LIMIT $3`,
    [fixtureId, beforeId, limit + 1, viewerId ?? 0],
  );
  const mine = viewerId
    ? await queryOne<any>(
        'SELECT r.*, u.display_name FROM match_reviews r JOIN users u ON u.id = r.user_id WHERE r.fixture_id = $1 AND r.user_id = $2',
        [fixtureId, viewerId],
      )
    : null;
  return {
    open: window.open,
    reason: window.reason,
    maxLength: MAX_REVIEW_LENGTH,
    summary: await reviewSummary(fixtureId),
    mine: mine ? reviewDTO(mine, viewerId) : null,
    items: rows.slice(0, limit).map((r) => reviewDTO(r, viewerId)),
    hasMore: rows.length > limit,
  };
}

export async function upsertReview(fixtureId: number, userId: number, rating: number, rawComment: string | null) {
  const w = await reviewWindow(fixtureId);
  if (!w.open) {
    const msg =
      w.reason === 'in_progress'
        ? 'Trận đang diễn ra — bạn có thể đánh giá sau khi trận kết thúc'
        : w.reason === 'not_started'
          ? 'Trận chưa diễn ra nên chưa thể đánh giá'
          : 'Trận bị hoãn hoặc hủy nên không thể đánh giá';
    throw new HttpError(409, 'review_closed', msg);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'bad_rating', 'Số sao phải từ 1 đến 5');
  const comment = rawComment === null ? null : sanitize(rawComment) || null;
  if (comment && [...comment].length > MAX_REVIEW_LENGTH) throw new HttpError(400, 'too_long', `Nhận xét tối đa ${MAX_REVIEW_LENGTH} ký tự`);
  // Sửa đánh giá đang bị ẩn KHÔNG tự hiện lại — tránh lách kiểm duyệt; quản trị viên quyết định hiện lại
  const row = await queryOne<any>(
    `WITH up AS (
       INSERT INTO match_reviews (fixture_id, user_id, rating, comment) VALUES ($1,$2,$3,$4)
       ON CONFLICT (fixture_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = now()
       RETURNING *)
     SELECT up.*, u.display_name FROM up JOIN users u ON u.id = up.user_id`,
    [fixtureId, userId, rating, comment],
  );
  gateway.broadcastToFixture(fixtureId, { type: 'reviews_updated', fixtureId });
  return reviewDTO(row, userId);
}

export async function deleteReview(fixtureId: number, userId: number) {
  const r = await queryOne('DELETE FROM match_reviews WHERE fixture_id = $1 AND user_id = $2 RETURNING id', [fixtureId, userId]);
  if (!r) throw new HttpError(404, 'not_found', 'Bạn chưa đánh giá trận này');
  gateway.broadcastToFixture(fixtureId, { type: 'reviews_updated', fixtureId });
}

export async function reportReview(reviewId: number, reporterId: number, reason: 'spam' | 'offensive' | 'other', note: string | null) {
  const r = await queryOne<any>('SELECT * FROM match_reviews WHERE id = $1', [reviewId]);
  if (!r) throw new HttpError(404, 'not_found', 'Không tìm thấy đánh giá');
  if (Number(r.user_id) === reporterId) throw new HttpError(400, 'own_review', 'Bạn không thể báo cáo đánh giá của chính mình');
  await query(
    `INSERT INTO review_reports (review_id, reporter_id, reason, note) VALUES ($1,$2,$3,$4) ON CONFLICT (review_id, reporter_id) DO NOTHING`,
    [reviewId, reporterId, reason, note],
  );
  const open = await queryOne<{ n: number }>(`SELECT count(DISTINCT reporter_id)::int AS n FROM review_reports WHERE review_id = $1 AND status = 'open'`, [reviewId]);
  if (r.status === 'visible' && (open?.n ?? 0) >= AUTO_HIDE_REPORTS) await setReviewHidden(reviewId, true, 'Bị nhiều người dùng báo cáo');
}

export async function setReviewHidden(reviewId: number, hidden: boolean, reason: string | null) {
  const row = await queryOne<any>(
    `UPDATE match_reviews SET status = $2, hidden_reason = $3 WHERE id = $1 RETURNING fixture_id`,
    [reviewId, hidden ? 'hidden' : 'visible', hidden ? reason : null],
  );
  if (!row) throw new HttpError(404, 'not_found', 'Không tìm thấy đánh giá');
  gateway.broadcastToFixture(row.fixture_id, { type: 'reviews_updated', fixtureId: row.fixture_id });
}

export async function openReviewReports() {
  return query<any>(
    `SELECT r.id AS review_id, r.fixture_id, r.rating, r.comment, r.status, u.display_name AS author,
       count(rr.id)::int AS reports, array_agg(DISTINCT rr.reason) AS reasons, max(rr.created_at) AS last_report
     FROM review_reports rr JOIN match_reviews r ON r.id = rr.review_id JOIN users u ON u.id = r.user_id
     WHERE rr.status = 'open' GROUP BY r.id, u.display_name ORDER BY last_report DESC LIMIT 100`,
  );
}

export async function resolveReviewReports(reviewId: number) {
  await query(`UPDATE review_reports SET status = 'resolved' WHERE review_id = $1 AND status = 'open'`, [reviewId]);
}
