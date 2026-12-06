import { Router } from 'express';
import { z } from 'zod';
import { llmConfigured } from '../analysis/llm.js';
import { requireAdmin } from '../auth/auth.js';
import { cache, cacheKind } from '../cache.js';
import { openReports, resolveReports, setHidden } from '../community/chat.js';
import { openReviewReports, resolveReviewReports, setReviewHidden } from '../community/reviews.js';
import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { fcmEnabled } from '../notifications/fcm.js';
import { newsStatus } from '../news/newsService.js';
import { dataModeLabel, getProvider } from '../providers/index.js';
import { ReplayProvider } from '../providers/replay/replayProvider.js';
import { providerHealth } from '../sync/health.js';
import { resetReplay, syncSchedule, workerStats } from '../sync/worker.js';
import { HttpError } from '../util/log.js';
import { gateway } from '../ws/gateway.js';
import { archiveDemoEnabled } from '../services/archiveDemo.js';

/** Quản trị tối giản (mục 4): giải hỗ trợ, trạng thái đồng bộ, hạn mức API. */
export const adminRouter = Router();
adminRouter.use(requireAdmin);

adminRouter.get('/status', async (_req, res) => {
  const calls = await queryOne<any>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT ok)::int AS errors,
       (SELECT quota_remaining FROM api_call_log WHERE quota_remaining IS NOT NULL ORDER BY id DESC LIMIT 1) AS quota_remaining
     FROM api_call_log WHERE created_at > now() - interval '24 hours'`,
  );
  const outbox = await query<any>(`SELECT status, count(*)::int AS n FROM outbox_jobs GROUP BY status`);
  const checkpoint = await queryOne<{ last_successful_sync_at: Date }>("SELECT last_successful_sync_at FROM sync_checkpoints WHERE source='bsd'");
  const p = getProvider();
  res.json({
    dataMode: config.dataMode,
    dataModeLabel: dataModeLabel(),
    replay: p instanceof ReplayProvider ? { anchor: new Date(p.anchorMs).toISOString(), speed: config.replaySpeed } : null,
    provider: {
      lastSuccessAt: providerHealth.lastSuccessAt,
      lastErrorAt: providerHealth.lastErrorAt,
      lastError: providerHealth.lastError,
      quotaExhaustedUntil: providerHealth.quotaExhaustedUntil,
      backoffUntil: providerHealth.backoffUntil,
    },
    apiCalls24h: calls,
    worker: { ...workerStats, lastSuccessfulSyncAt: checkpoint?.last_successful_sync_at ?? null },
    outbox: Object.fromEntries(outbox.map((o) => [o.status, o.n])),
    websocket: gateway.stats(),
    services: { ai: llmConfigured(), push: fcmEnabled(), cache: cacheKind() },
    news: newsStatus,
  });
});

adminRouter.get('/api-calls', async (_req, res) => {
  res.json({ items: await query('SELECT * FROM api_call_log ORDER BY id DESC LIMIT 100') });
});

adminRouter.get('/competitions', async (_req, res) => {
  res.json({ items: await query('SELECT id, provider, provider_id, name, country, type, supported, has_standings FROM competitions ORDER BY provider, id') });
});

adminRouter.patch('/competitions/:id', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { supported } = z.object({ supported: z.boolean() }).parse(req.body);
  const row = await queryOne('UPDATE competitions SET supported = $2 WHERE id = $1 RETURNING id, name, supported', [id, supported]);
  if (!row) throw new HttpError(404, 'not_found', 'Không tìm thấy giải đấu');
  await cache.invalidate('');
  res.json(row);
});

adminRouter.post('/sync', async (_req, res) => {
  if (archiveDemoEnabled()) throw new HttpError(409, 'archive_demo', 'Dừng phiên demo trước khi đồng bộ nguồn');
  await syncSchedule();
  res.json({ ok: true });
});

adminRouter.post('/replay/restart', async (_req, res) => {
  if (!(getProvider() instanceof ReplayProvider)) throw new HttpError(400, 'not_replay', 'Chỉ dùng được ở chế độ dữ liệu mô phỏng');
  await resetReplay();
  res.json({ ok: true, message: 'Đã phát lại từ đầu. Trận kịch bản bắt đầu sau khoảng 3 phút — kịp dự đoán tỉ số trước giờ bóng lăn.' });
});

// ------------------------------------------------------------------ FR15: xử lý báo cáo nội dung thảo luận
adminRouter.get('/reports', async (_req, res) => {
  res.json({ items: await openReports() });
});

adminRouter.post('/messages/:id/hide', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().max(200).optional() }).parse(req.body ?? {});
  await setHidden(id, true, reason ?? 'Vi phạm quy định thảo luận');
  await resolveReports(id);
  res.status(204).end();
});

adminRouter.post('/messages/:id/unhide', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  await setHidden(id, false, null);
  await resolveReports(id);
  res.status(204).end();
});

adminRouter.post('/messages/:id/dismiss', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  await resolveReports(id);
  res.status(204).end();
});

// ------------------------------------------------------------------ Notion mục 6: kiểm duyệt đánh giá trận
adminRouter.get('/review-reports', async (_req, res) => {
  res.json({ items: await openReviewReports() });
});

adminRouter.post('/reviews/:id/:action', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const action = z.enum(['hide', 'unhide', 'dismiss']).parse(req.params.action);
  if (action === 'hide') await setReviewHidden(id, true, 'Vi phạm quy định cộng đồng');
  if (action === 'unhide') await setReviewHidden(id, false, null);
  await resolveReviewReports(id);
  res.status(204).end();
});
