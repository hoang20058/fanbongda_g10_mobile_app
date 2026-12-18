import { query } from '../db/pool.js';

/**
 * FR03 — nhắc trước trận (mặc định 15 phút, người dùng chọn 15/30/60).
 * Khóa chống trùng gồm cả giờ bóng lăn: khi giờ thi đấu đổi, nhắc được lập lại theo giờ mới,
 * còn nhắc theo giờ cũ chưa gửi sẽ bị hủy ở bước gửi (outbox kiểm tra lại giờ).
 */
export async function scheduleReminders(now = new Date()): Promise<number> {
  const fixtures = await query<any>(
    `SELECT f.id, f.kickoff_at, f.competition_id, f.home_team_id, f.away_team_id, ht.name AS h_name, at.name AS a_name
     FROM current_fixtures f
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     JOIN teams ht ON ht.id = f.home_team_id
     JOIN teams at ON at.id = f.away_team_id
     WHERE f.status_group = 'scheduled' AND f.kickoff_at > $1 AND f.kickoff_at <= $1::timestamptz + interval '60 minutes'`,
    [now],
  );
  let created = 0;
  for (const f of fixtures) {
    const secondsLeft = Math.floor((new Date(f.kickoff_at).getTime() - now.getTime()) / 1000);
    const minutesLeft = Math.max(1, Math.round(secondsLeft / 60));
    const kickoffEpoch = Math.floor(new Date(f.kickoff_at).getTime() / 1000);
    const rows = await query<{ id: number }>(
      `WITH recipients AS (
         SELECT DISTINCT fl.user_id
         FROM follows fl
         LEFT JOIN notification_preferences p ON p.user_id = fl.user_id
         WHERE ((fl.target_type = 'team' AND fl.target_id IN ($1, $2)) OR (fl.target_type = 'competition' AND fl.target_id = $3))
           AND COALESCE(p.enabled, TRUE) AND COALESCE(p.pre_match, TRUE)
           AND COALESCE(p.pre_match_minutes, 15) * 60 >= $4
       ), inserted AS (
         INSERT INTO notifications (user_id, fixture_id, type, dedupe_key, title, body)
         SELECT r.user_id, $5, 'pre_match', r.user_id::text || ':' || $6, $7, $8 FROM recipients r
         ON CONFLICT (dedupe_key) DO NOTHING RETURNING id
       )
       INSERT INTO outbox_jobs (kind, notification_id) SELECT 'push', id FROM inserted RETURNING id`,
      [
        f.home_team_id,
        f.away_team_id,
        f.competition_id,
        secondsLeft,
        f.id,
        `pre_match:${f.id}:${kickoffEpoch}`,
        `Sắp diễn ra: ${f.h_name} vs ${f.a_name}`,
        `Trận đấu bắt đầu sau khoảng ${minutesLeft} phút`,
      ],
    );
    created += rows.length;
  }
  return created;
}
