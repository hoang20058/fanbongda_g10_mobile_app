import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { optionalAuth } from './auth/auth.js';
import { BACKEND_ID } from './lanDiscovery.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { communityRouter } from './routes/community.js';
import { meRouter } from './routes/me.js';
import { newsRouter } from './routes/news.js';
import { publicRouter } from './routes/public.js';
import { HttpError, log } from './util/log.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));
  app.use(optionalAuth);

  app.get('/health', (_req, res) => res.set('X-Fanthethao-Backend', BACKEND_ID).json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api/me', meRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', communityRouter);
  app.use('/api', newsRouter);
  app.use('/api', publicRouter);

  // Trang quản trị nội bộ tối giản
  const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
  app.use('/admin', express.static(publicDir, { index: 'admin.html' }));

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Không tìm thấy đường dẫn')));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return res.status(400).json({ error: { code: 'validation', message: first?.message ?? 'Dữ liệu không hợp lệ', field: first?.path.join('.') } });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    if ((err as any)?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'JSON không hợp lệ' } });
    log.error('http', 'Lỗi không mong đợi', err);
    res.status(500).json({ error: { code: 'internal', message: 'Máy chủ gặp lỗi, vui lòng thử lại' } });
  });
  return app;
}
