import { query, queryOne, tx } from '../db/pool.js';
import { log } from '../util/log.js';
import { gateway } from '../ws/gateway.js';
import { fcmEnabled, sendPush } from './fcm.js';

const MAX_ATTEMPTS = 5;

/**
 * Xử lý outbox: gửi thông báo tới ứng dụng (WebSocket nếu đang mở, FCM nếu đã cấu hình).
 * Lỗi tạm thời → thử lại với backoff lũy thừa; quá 5 lần → failed.
 */
export async function processOutbox(limit = 50): Promise<number> {
  const jobs = await tx(async (c) => {
    const rows = await query<{ id: number; notification_id: number; attempts: number }>(
      `SELECT id, notification_id, attempts FROM outbox_jobs
       WHERE status = 'pending' AND next_attempt_at <= now()
       ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
      c,
    );
    if (rows.length) {
      await c.query(
        `UPDATE outbox_jobs SET attempts = attempts + 1, next_attempt_at = now() + interval '60 seconds', updated_at = now()
         WHERE id = ANY($1::bigint[])`,
        [rows.map((r) => r.id)],
      );
    }
    return rows;
  });

  for (const job of jobs) {
    try {
      await deliver(job.id, job.notification_id);
    } catch (e) {
      const attempts = job.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      await query(
        `UPDATE outbox_jobs SET status = $2, last_error = $3,
           next_attempt_at = now() + ($4::int * interval '1 second'), updated_at = now() WHERE id = $1`,
        [job.id, failed ? 'failed' : 'pending', (e as Error).message, 5 * 2 ** attempts],
      );
      if (failed) await query(`UPDATE notifications SET status = 'failed' WHERE id = $1`, [job.notification_id]);
      log.warn('outbox', `Gửi thông báo #${job.notification_id} lỗi (lần ${attempts})`, (e as Error).message);
    }
  }
  return jobs.length;
}

async function deliver(jobId: number, notificationId: number) {
  const n = await queryOne<any>(
    `SELECT n.*, f.status_group, f.kickoff_at FROM notifications n
     LEFT JOIN fixtures f ON f.id = n.fixture_id WHERE n.id = $1`,
    [notificationId],
  );
  if (!n) {
    await query(`UPDATE outbox_jobs SET status = 'cancelled', updated_at = now() WHERE id = $1`, [jobId]);
    return;
  }

  // Nhắc trước trận: chỉ gửi nếu giờ thi đấu không đổi và trận chưa bắt đầu/hoãn (FR03)
  if (n.type === 'pre_match') {
    const keyEpoch = Number(String(n.dedupe_key).split(':').pop());
    const kickoffEpoch = n.kickoff_at ? Math.floor(new Date(n.kickoff_at).getTime() / 1000) : -1;
    if (n.status_group !== 'scheduled' || keyEpoch !== kickoffEpoch || new Date(n.kickoff_at).getTime() <= Date.now()) {
      await query(`UPDATE outbox_jobs SET status = 'cancelled', updated_at = now() WHERE id = $1`, [jobId]);
      await query(`UPDATE notifications SET status = 'cancelled' WHERE id = $1`, [notificationId]);
      return;
    }
  }

  const payload = {
    notificationId: String(n.id),
    type: n.type,
    title: n.title,
    body: n.body,
    fixtureId: n.fixture_id ? String(n.fixture_id) : '',
    // Notion mục 5: thông báo tin tức — chạm vào mở bài viết
    articleId: n.article_id ? String(n.article_id) : '',
  };

  gateway.sendToUser(n.user_id, {
    type: 'notification',
    notification: { ...payload, id: n.id, fixtureId: n.fixture_id, articleId: n.article_id, createdAt: new Date(n.created_at).toISOString() },
  });

  if (fcmEnabled()) {
    const tokens = (await query<{ token: string }>('SELECT token FROM device_tokens WHERE user_id = $1', [n.user_id])).map((r) => r.token);
    if (tokens.length) {
      const res = await sendPush(tokens, payload);
      if (res.invalidTokens.length) await query('DELETE FROM device_tokens WHERE token = ANY($1::text[])', [res.invalidTokens]);
      const deliverable = tokens.length - res.invalidTokens.length;
      if (deliverable > 0 && res.failures === deliverable) throw new Error('FCM tạm thời không gửi được');
    }
  }

  await query(`UPDATE outbox_jobs SET status = 'done', updated_at = now() WHERE id = $1`, [jobId]);
  await query(`UPDATE notifications SET status = 'sent', sent_at = now() WHERE id = $1`, [notificationId]);
}
