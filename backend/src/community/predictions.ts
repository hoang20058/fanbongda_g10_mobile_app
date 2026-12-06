import pg from 'pg';
import { Db, pool, query, queryOne, tx } from '../db/pool.js';
import { HttpError } from '../util/log.js';

/**
 * FR16 — dự đoán tỉ số; FR17 + BR05 — chấm điểm và huy hiệu.
 *
 * Khóa dự đoán theo GIỜ SERVER (now() của PostgreSQL): khóa khi đến giờ khởi tranh đã biết hoặc khi đã
 * nhận trạng thái bắt đầu, tùy điều kiện nào đến trước. Trận đổi lịch chỉ mở lại khi xác nhận chưa bắt đầu
 * (chưa từng ghi nhận started_at và trạng thái vẫn là "sắp diễn ra").
 *
 * Chấm điểm: tỉ số sau 90 phút + bù giờ (ft_home/ft_away, không tính hiệp phụ, luân lưu).
 * Đúng tỉ số 3 điểm; đúng kết quả thắng/hòa/thua 1 điểm; còn lại 0.
 * Mỗi phiên bản kết quả chỉ chấm một lần (UNIQUE prediction_id + result_version); nguồn sửa kết quả →
 * phiên bản mới, sổ điểm ghi phần chênh lệch nên tổng điểm luôn bằng điểm theo kết quả mới nhất.
 */

export const POINTS = { exact: 3, outcome: 1, other: 0 } as const;
export const BADGES = {
  active_fan: { code: 'active_fan', name: 'Fan tích cực', description: 'Đạt 20 điểm dự đoán', threshold: 20 },
} as const;

export interface LockState {
  open: boolean;
  reason: 'kickoff' | 'started' | 'not_scheduled' | null;
}

export async function lockState(fixtureId: number, db: Db = pool): Promise<LockState & { kickoffAt: Date; statusGroup: string }> {
  const f = await queryOne<{ kickoff_at: Date; status_group: string; started_at: Date | null; kickoff_passed: boolean }>(
    `SELECT kickoff_at, status_group, started_at, kickoff_at <= now() AS kickoff_passed FROM fixtures WHERE id = $1`,
    [fixtureId],
    db,
  );
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  let reason: LockState['reason'] = null;
  if (f.started_at !== null) reason = 'started';
  else if (f.status_group !== 'scheduled') reason = f.status_group === 'live' || f.status_group === 'finished' ? 'started' : 'not_scheduled';
  else if (f.kickoff_passed) reason = 'kickoff';
  return { open: reason === null, reason, kickoffAt: f.kickoff_at, statusGroup: f.status_group };
}

export function pointsFor(pred: { home_goals: number; away_goals: number }, home: number, away: number): number {
  if (pred.home_goals === home && pred.away_goals === away) return POINTS.exact;
  if (Math.sign(pred.home_goals - pred.away_goals) === Math.sign(home - away)) return POINTS.outcome;
  return POINTS.other;
}

export async function upsertPrediction(fixtureId: number, userId: number, home: number, away: number) {
  return tx(async (c) => {
    // Khóa dòng trận để kiểm tra trạng thái khóa và ghi dự đoán trong cùng một giao dịch
    await c.query('SELECT 1 FROM fixtures WHERE id = $1 FOR SHARE', [fixtureId]);
    const lock = await lockState(fixtureId, c);
    if (!lock.open) {
      const msg =
        lock.reason === 'kickoff' || lock.reason === 'started'
          ? 'Đã khóa dự đoán vì trận đấu đã đến giờ hoặc đã bắt đầu'
          : 'Trận đấu chưa có lịch thi đấu xác định nên chưa nhận dự đoán';
      throw new HttpError(409, 'prediction_locked', msg);
    }
    return queryOne(
      `INSERT INTO predictions (fixture_id, user_id, home_goals, away_goals) VALUES ($1,$2,$3,$4)
       ON CONFLICT (fixture_id, user_id) DO UPDATE SET home_goals = EXCLUDED.home_goals, away_goals = EXCLUDED.away_goals, updated_at = now()
       RETURNING *`,
      [fixtureId, userId, home, away],
      c,
    );
  });
}

/**
 * Chấm (hoặc chấm lại) mọi dự đoán của trận nếu có kết quả hoàn tất mới.
 * Gọi nhiều lần với cùng kết quả là an toàn (không cộng điểm lần hai).
 */
export async function scoreFixture(fixtureId: number): Promise<{ scored: number; resultVersion: number } | null> {
  const outcome = await tx(async (c) => {
    const f = await queryOne<{ status_group: string; ft_home: number | null; ft_away: number | null; result_key: string | null; result_version: number }>(
      'SELECT status_group, ft_home, ft_away, result_key, result_version FROM fixtures WHERE id = $1 FOR UPDATE',
      [fixtureId],
      c,
    );
    if (!f) return null;
    let key: string | null = null;
    if (f.status_group === 'finished' && f.ft_home !== null && f.ft_away !== null) key = `${f.ft_home}-${f.ft_away}`;
    // Trận đã chấm nhưng sau đó bị xác nhận hủy/bỏ dở → kết quả "void", điểm về 0
    else if (f.status_group === 'cancelled' && f.result_key !== null && f.result_key !== 'void') key = 'void';
    if (key === null || key === f.result_key) return null;

    const version = f.result_version + 1;
    await c.query('UPDATE fixtures SET result_key = $2, result_version = $3 WHERE id = $1', [fixtureId, key, version]);
    const preds = await query<{ id: number; user_id: number; home_goals: number; away_goals: number; points: number | null }>(
      'SELECT id, user_id, home_goals, away_goals, points FROM predictions WHERE fixture_id = $1 FOR UPDATE',
      [fixtureId],
      c,
    );
    const users = new Set<number>();
    for (const p of preds) {
      const pts = key === 'void' ? 0 : pointsFor(p, f.ft_home!, f.ft_away!);
      const ins = await c.query(
        `INSERT INTO point_ledger (user_id, prediction_id, fixture_id, result_version, result_key, points, delta)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (prediction_id, result_version) DO NOTHING`,
        [p.user_id, p.id, fixtureId, version, key, pts, pts - (p.points ?? 0)],
      );
      if (ins.rowCount) {
        await c.query('UPDATE predictions SET points = $2, scored_result_version = $3 WHERE id = $1', [p.id, pts, version]);
        users.add(p.user_id);
      }
    }
    await recomputeBadges([...users], c);
    return { scored: preds.length, resultVersion: version };
  });
  return outcome;
}

export async function totalPoints(userId: number, db: Db = pool): Promise<number> {
  const r = await queryOne<{ total: number }>('SELECT COALESCE(SUM(delta), 0)::int AS total FROM point_ledger WHERE user_id = $1', [userId], db);
  return r?.total ?? 0;
}

/** Cấp hoặc thu hồi huy hiệu theo tổng điểm hiện tại (BR05: cập nhật huy hiệu khi tính lại). */
export async function recomputeBadges(userIds: number[], db: pg.PoolClient | pg.Pool = pool) {
  const b = BADGES.active_fan;
  for (const userId of userIds) {
    const total = await totalPoints(userId, db);
    if (total >= b.threshold) {
      await db.query(
        `INSERT INTO badges (user_id, code) VALUES ($1, $2)
         ON CONFLICT (user_id, code) DO UPDATE SET
           awarded_at = CASE WHEN badges.revoked_at IS NOT NULL THEN now() ELSE badges.awarded_at END,
           revoked_at = NULL`,
        [userId, b.code],
      );
    } else {
      await db.query(`UPDATE badges SET revoked_at = now() WHERE user_id = $1 AND code = $2 AND revoked_at IS NULL`, [userId, b.code]);
    }
  }
}

export async function fanStats(userId: number) {
  const points = await totalPoints(userId);
  const counts = await queryOne<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE points IS NOT NULL)::int AS scored,
       count(*) FILTER (WHERE points = 3)::int AS exact,
       count(*) FILTER (WHERE points = 1)::int AS outcome
     FROM predictions WHERE user_id = $1`,
    [userId],
  );
  const rows = await query<any>('SELECT * FROM badges WHERE user_id = $1', [userId]);
  const b = BADGES.active_fan;
  const mine = rows.find((r) => r.code === b.code);
  const active = !!mine && mine.revoked_at === null;
  return {
    points,
    predictions: counts,
    badges: [
      {
        code: b.code,
        name: b.name,
        description: b.description,
        threshold: b.threshold,
        earned: active,
        awardedAt: active ? new Date(mine.awarded_at).toISOString() : null,
        progress: Math.min(points, b.threshold),
      },
    ],
    rules: POINTS,
    note: 'Điểm và huy hiệu chỉ mang tính giải trí, không quy đổi thành tiền hoặc tài sản.',
  };
}
