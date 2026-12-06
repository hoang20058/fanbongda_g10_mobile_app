import { Router } from 'express';
import { z } from 'zod';
import { getArticle, listNews } from '../news/newsService.js';
import { HttpError } from '../util/log.js';

/** Notion mục 4 — tin tức tổng hợp (khách cũng xem được). */
export const newsRouter = Router();

export const pageQuery = z.object({
  teamId: z.coerce.number().int().positive().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

newsRouter.get('/news', async (req, res) => {
  const q = pageQuery.parse(req.query);
  res.json(await listNews({ teamIds: q.teamId ? [q.teamId] : null, before: q.before ?? null, limit: q.limit }));
});

newsRouter.get('/news/:id', async (req, res) => {
  const r = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!r.success) throw new HttpError(400, 'bad_id', 'Mã không hợp lệ');
  res.json(await getArticle(r.data));
});
