import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../util/log.js';

export interface AuthUser {
  id: number;
  role: 'user' | 'admin';
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/** FR01: mật khẩu băm bằng bcrypt (cost 10), không lưu văn bản thuần. */
export function hashPassword(plain: string) {
  return bcrypt.hash(plain, 10);
}

export function verifyPassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: String(user.id), role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const p = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    const id = Number(p.sub);
    if (!Number.isFinite(id)) return null;
    return { id, role: p.role === 'admin' ? 'admin' : 'user' };
  } catch {
    return null;
  }
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return null;
}

/** Gắn req.user nếu có token hợp lệ; khách vẫn được đọc dữ liệu (mục 4). */
export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const t = bearer(req);
  if (t) req.user = verifyToken(t) ?? undefined;
  next();
}

/** Backend xác thực các thao tác ghi dữ liệu theo tài khoản (FR01). */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const t = bearer(req);
  const u = t ? verifyToken(t) : null;
  if (!u) return next(new HttpError(401, 'unauthorized', 'Bạn cần đăng nhập để thực hiện thao tác này'));
  req.user = u;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'forbidden', 'Chỉ quản trị viên được truy cập'));
    next();
  });
}

/** Giới hạn tần suất đơn giản trong bộ nhớ (chống dò mật khẩu). */
export function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    // Theo người dùng nếu đã đăng nhập, nếu không theo địa chỉ IP
    const key = req.user ? `u:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) {
      hits.set(key, { count: 1, reset: now + opts.windowMs });
      return next();
    }
    h.count++;
    if (h.count > opts.max) return next(new HttpError(429, 'rate_limited', 'Bạn thao tác quá nhanh, vui lòng thử lại sau'));
    next();
  };
}
