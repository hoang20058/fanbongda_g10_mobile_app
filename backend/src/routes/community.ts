import { Router } from 'express';
import { z } from 'zod';
import { preMatchInsight } from '../analysis/insight.js';
import { answerQuestion, QA_SUGGESTIONS } from '../analysis/qa.js';
import { rateLimit, requireAuth } from '../auth/auth.js';
import { addReaction, listMessages, MAX_MESSAGE_LENGTH, postMessage, reactionTotals, REACTIONS, reportMessage } from '../community/chat.js';
import { lockState, POINTS, upsertPrediction } from '../community/predictions.js';
import { deleteReview, listReviews, reportReview, upsertReview } from '../community/reviews.js';
import { castVote, getVotes } from '../community/votes.js';
import { queryOne } from '../db/pool.js';
import { fixtureAbsences } from '../services/fixtureAbsences.js';
import { archiveActiveFixture, archiveDemoEnabled, archivePlayerStats } from '../services/archiveDemo.js';
import { fixturePlayerStats, playerDossier, playerMatchHistory, playerProfile } from '../services/players.js';
import { pitchData } from '../services/pitch.js';
import { HttpError } from '../util/log.js';
import { gateway } from '../ws/gateway.js';

/** Các tính năng P1: cầu thủ, hỏi đáp, nhận định, thảo luận, reaction, dự đoán, bình chọn. */
export const communityRouter = Router();

const id = (raw: string | string[]) => {
  const r = z.coerce.number().int().positive().safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!r.success) throw new HttpError(400, 'bad_id', 'Mã không hợp lệ');
  return r.data;
};

async function ensureFixture(fixtureId: number) {
  const f = await queryOne('SELECT 1 FROM fixtures WHERE id = $1', [fixtureId]);
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
}

// ------------------------------------------------------------------ FR09: cầu thủ
communityRouter.get('/players/:id', async (req, res) => {
  res.json(await playerProfile(id(req.params.id)));
});

communityRouter.get('/players/:id/profile', async (req, res) => {
  res.json(await playerDossier(id(req.params.id)));
});

communityRouter.get('/players/:id/matches', async (req, res) => {
  const { offset, source } = z.object({ offset: z.coerce.number().int().min(0).max(10000).default(0),
    source: z.enum(['bsd', 'local']).optional() }).parse(req.query);
  res.json(await playerMatchHistory(id(req.params.id), offset, source));
});

communityRouter.get('/fixtures/:id/players', async (req, res) => {
  const fixtureId = id(req.params.id);
  res.json(archivePlayerStats(fixtureId) ?? await fixturePlayerStats(fixtureId));
});

communityRouter.get('/fixtures/:id/absences', async (req, res) => {
  if (archiveDemoEnabled()) return res.json({ available: false, home: [], away: [] });
  res.json(await fixtureAbsences(id(req.params.id)));
});

// ------------------------------------------------------------------ FR12: hỏi đáp thống kê
const qaLimiter = rateLimit({ windowMs: 60_000, max: 10 });
communityRouter.get('/fixtures/:id/ask', async (_req, res) => {
  res.json({ suggestions: QA_SUGGESTIONS });
});
communityRouter.post('/fixtures/:id/ask', qaLimiter, async (req, res) => {
  const fixtureId = id(req.params.id);
  if (archiveActiveFixture(fixtureId)) throw new HttpError(409, 'archive_demo', 'Hỏi đáp mở sau khi trận demo kết thúc');
  const { question } = z.object({ question: z.string().trim().min(3, 'Câu hỏi quá ngắn').max(200, 'Câu hỏi tối đa 200 ký tự') }).parse(req.body);
  res.json(await answerQuestion(fixtureId, question, req.user?.id ?? null));
});

// ------------------------------------------------------------------ FR13: nhận định trước trận
communityRouter.get('/fixtures/:id/insight', async (req, res) => {
  if (archiveDemoEnabled()) throw new HttpError(409, 'archive_demo', 'Nhận định trước trận không có trong phiên demo');
  res.json(await preMatchInsight(id(req.params.id)));
});

// ------------------------------------------------------------------ FR15: phòng thảo luận
communityRouter.get('/fixtures/:id/chat', async (req, res) => {
  const fixtureId = id(req.params.id);
  await ensureFixture(fixtureId);
  const q = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(50).default(30) }).parse(req.query);
  res.json({ ...(await listMessages(fixtureId, q.before ?? null, q.limit)), maxLength: MAX_MESSAGE_LENGTH });
});

communityRouter.post('/fixtures/:id/chat', requireAuth, async (req, res) => {
  const { content } = z.object({ content: z.string().max(2000) }).parse(req.body);
  res.status(201).json(await postMessage(id(req.params.id), req.user!.id, content));
});

communityRouter.post('/chat/messages/:id/report', requireAuth, async (req, res) => {
  const b = z.object({ reason: z.enum(['spam', 'offensive', 'other']), note: z.string().trim().max(200).optional() }).parse(req.body);
  await reportMessage(id(req.params.id), req.user!.id, b.reason, b.note ?? null);
  res.status(204).end();
});

communityRouter.get('/fixtures/:id/reactions', async (req, res) => {
  const fixtureId = id(req.params.id);
  await ensureFixture(fixtureId);
  res.json({ allowed: REACTIONS, totals: await reactionTotals(fixtureId) });
});

communityRouter.post('/fixtures/:id/reactions', requireAuth, async (req, res) => {
  const fixtureId = id(req.params.id);
  await ensureFixture(fixtureId);
  const { emoji } = z.object({ emoji: z.string().max(8) }).parse(req.body);
  addReaction(fixtureId, req.user!.id, emoji);
  res.status(202).json({ accepted: true });
});

// ------------------------------------------------------------------ FR16: dự đoán tỉ số
communityRouter.get('/fixtures/:id/prediction', async (req, res) => {
  const fixtureId = id(req.params.id);
  const lock = await lockState(fixtureId);
  const f = await queryOne<any>('SELECT ft_home, ft_away, result_key, result_version, status_group, status_code FROM fixtures WHERE id = $1', [fixtureId]);
  const mine = req.user
    ? await queryOne<any>(
        `SELECT p.*, (SELECT count(*)::int FROM point_ledger l WHERE l.prediction_id = p.id) AS scorings
         FROM predictions p WHERE p.fixture_id = $1 AND p.user_id = $2`,
        [fixtureId, req.user.id],
      )
    : null;
  res.json({
    open: lock.open,
    lockReason: lock.reason,
    locksAt: lock.kickoffAt.toISOString(),
    serverTime: new Date().toISOString(),
    rules: POINTS,
    result:
      f.result_key && f.result_key !== 'void'
        ? { home: f.ft_home, away: f.ft_away, version: f.result_version, note: 'Tỉ số sau 90 phút và bù giờ, không tính hiệp phụ và luân lưu' }
        : null,
    resultVoid: f.result_key === 'void',
    mine: mine
      ? {
          homeGoals: mine.home_goals,
          awayGoals: mine.away_goals,
          updatedAt: new Date(mine.updated_at).toISOString(),
          points: mine.points,
          scoredVersion: mine.scored_result_version,
          // true khi nguồn đã sửa kết quả và điểm được tính lại (BR05)
          recalculated: mine.scorings > 1,
        }
      : null,
  });
});

communityRouter.put('/fixtures/:id/prediction', requireAuth, async (req, res) => {
  const b = z
    .object({
      homeGoals: z.number().int('Số bàn phải là số nguyên').min(0, 'Số bàn không âm').max(20, 'Tối đa 20 bàn'),
      awayGoals: z.number().int('Số bàn phải là số nguyên').min(0, 'Số bàn không âm').max(20, 'Tối đa 20 bàn'),
    })
    .parse(req.body);
  const row = await upsertPrediction(id(req.params.id), req.user!.id, b.homeGoals, b.awayGoals);
  res.json({ homeGoals: row.home_goals, awayGoals: row.away_goals, updatedAt: new Date(row.updated_at).toISOString() });
});

// ------------------------------------------------------------------ P2 (FR19/FR20): sơ đồ cú sút, heatmap, theo dõi trên sân
communityRouter.get('/fixtures/:id/pitch', async (req, res) => {
  res.json(await pitchData(id(req.params.id)));
});

// ------------------------------------------------------------------ Notion mục 6: đánh giá trận của người hâm mộ
const reviewLimiter = rateLimit({ windowMs: 60_000, max: 10 });

communityRouter.get('/fixtures/:id/reviews', async (req, res) => {
  const q = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }).parse(req.query);
  res.json(await listReviews(id(req.params.id), req.user?.id ?? null, q.before ?? null, q.limit));
});

communityRouter.put('/fixtures/:id/review', requireAuth, reviewLimiter, async (req, res) => {
  const b = z
    .object({
      rating: z.number().int('Số sao phải là số nguyên').min(1, 'Số sao từ 1 đến 5').max(5, 'Số sao từ 1 đến 5'),
      comment: z.string().max(2000).nullable().optional(),
    })
    .parse(req.body);
  res.json(await upsertReview(id(req.params.id), req.user!.id, b.rating, b.comment ?? null));
});

communityRouter.delete('/fixtures/:id/review', requireAuth, async (req, res) => {
  await deleteReview(id(req.params.id), req.user!.id);
  res.status(204).end();
});

communityRouter.post('/reviews/:id/report', requireAuth, async (req, res) => {
  const b = z.object({ reason: z.enum(['spam', 'offensive', 'other']), note: z.string().trim().max(200).optional() }).parse(req.body);
  await reportReview(id(req.params.id), req.user!.id, b.reason, b.note ?? null);
  res.status(204).end();
});

// ------------------------------------------------------------------ FR17: bình chọn cầu thủ
communityRouter.get('/fixtures/:id/votes', async (req, res) => {
  res.json(await getVotes(id(req.params.id), req.user?.id ?? null));
});

communityRouter.put('/fixtures/:id/vote', requireAuth, async (req, res) => {
  const fixtureId = id(req.params.id);
  const b = z.object({ teamId: z.number().int().positive(), playerKey: z.string().min(1).max(200) }).parse(req.body);
  await castVote(fixtureId, req.user!.id, b.teamId, b.playerKey);
  gateway.broadcastToFixture(fixtureId, { type: 'votes_updated', fixtureId });
  res.json(await getVotes(fixtureId, req.user!.id));
});
