import { Db, pool, query } from '../db/pool.js';

export type PrefField = 'pre_match' | 'kickoff' | 'goal' | 'red_card' | 'full_time';
const PREF_FIELDS: PrefField[] = ['pre_match', 'kickoff', 'goal', 'red_card', 'full_time'];

export interface FixtureForNotify {
  id: number;
  competition_id: number;
  home_team_id: number;
  away_team_id: number;
}

/**
 * Tạo thông báo cho người đang theo dõi đội nhà, đội khách hoặc giải đấu (BR07):
 *  - chỉ gửi loại sự kiện người dùng đã bật, và khi người dùng không tắt toàn bộ thông báo;
 *  - theo dõi chồng lặp (theo cả đội, giải và cầu thủ) vẫn chỉ tạo MỘT thông báo — nhờ DISTINCT + dedupe_key;
 *  - xử lý lại cùng một bản cập nhật không tạo thông báo trùng (BR04) — ON CONFLICT DO NOTHING.
 *
 * Mỗi thông báo kèm một outbox job để gửi push có thử lại (mục 8).
 */
export async function notifyFollowers(
  fixture: FixtureForNotify,
  opts: { type: string; key: string; title: string; body: string; pref: PrefField; filterUserIds?: number[]; playerIds?: number[] },
  db: Db = pool,
): Promise<number> {
  if (!PREF_FIELDS.includes(opts.pref)) throw new Error(`pref không hợp lệ: ${opts.pref}`);
  const params: unknown[] = [
    fixture.home_team_id,
    fixture.away_team_id,
    fixture.competition_id,
    fixture.id,
    opts.type,
    opts.key,
    opts.title,
    opts.body,
  ];
  // Người theo dõi cầu thủ nhận thông báo về sự kiện của chính cầu thủ đó (bàn thắng, thẻ đỏ…)
  let playerClause = '';
  if (opts.playerIds?.length) {
    params.push(opts.playerIds);
    playerClause = `OR (fl.target_type = 'player' AND fl.target_id = ANY($${params.length}::bigint[]))`;
  }
  let extraFilter = '';
  if (opts.filterUserIds) {
    params.push(opts.filterUserIds);
    extraFilter = `AND fl.user_id = ANY($${params.length}::bigint[])`;
  }
  const rows = await query<{ id: number }>(
    `WITH recipients AS (
       SELECT DISTINCT fl.user_id
       FROM follows fl
       LEFT JOIN notification_preferences p ON p.user_id = fl.user_id
       WHERE ((fl.target_type = 'team' AND fl.target_id IN ($1, $2))
           OR (fl.target_type = 'competition' AND fl.target_id = $3)
           ${playerClause})
         AND COALESCE(p.enabled, TRUE)
         AND COALESCE(p.${opts.pref}, TRUE)
         ${extraFilter}
     ), inserted AS (
       INSERT INTO notifications (user_id, fixture_id, type, dedupe_key, title, body)
       SELECT r.user_id, $4, $5, r.user_id::text || ':' || $6, $7, $8 FROM recipients r
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id
     )
     INSERT INTO outbox_jobs (kind, notification_id) SELECT 'push', id FROM inserted RETURNING id`,
    params,
    db,
  );
  return rows.length;
}
