import { Router } from 'express';
import { z } from 'zod';
import { hashPassword, rateLimit, requireAuth, signToken, verifyPassword } from '../auth/auth.js';
import { query, queryOne } from '../db/pool.js';
import { HttpError } from '../util/log.js';

export const authRouter = Router();

export function userDTO(u: any) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    onboarded: u.onboarded,
    createdAt: new Date(u.created_at).toISOString(),
  };
}

const limiter = rateLimit({ windowMs: 60_000, max: 20 });

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email không hợp lệ').max(120),
  password: z.string().min(6, 'Mật khẩu cần ít nhất 6 ký tự').max(100),
  displayName: z.string().trim().min(2, 'Tên hiển thị cần ít nhất 2 ký tự').max(50),
});

// FR01 — đăng ký
authRouter.post('/register', limiter, async (req, res) => {
  const body = registerSchema.parse(req.body);
  const exists = await queryOne('SELECT 1 FROM users WHERE email = $1', [body.email]);
  if (exists) throw new HttpError(409, 'email_taken', 'Email này đã được đăng ký');
  const user = await queryOne<any>(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING *`,
    [body.email, await hashPassword(body.password), body.displayName],
  );
  await query('INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
  res.status(201).json({ token: signToken({ id: user.id, role: user.role }), user: userDTO(user) });
});

// FR01 — đăng nhập
authRouter.post('/login', limiter, async (req, res) => {
  const body = z
    .object({ email: z.string().trim().toLowerCase().email('Email không hợp lệ'), password: z.string().min(1, 'Vui lòng nhập mật khẩu') })
    .parse(req.body);
  const user = await queryOne<any>('SELECT * FROM users WHERE email = $1', [body.email]);
  if (!user || !(await verifyPassword(body.password, user.password_hash))) {
    throw new HttpError(401, 'invalid_credentials', 'Email hoặc mật khẩu không đúng');
  }
  res.json({ token: signToken({ id: user.id, role: user.role }), user: userDTO(user) });
});

// FR01 — đăng xuất: gỡ token push của thiết bị để không nhận thông báo của tài khoản cũ
authRouter.post('/logout', requireAuth, async (req, res) => {
  const { deviceToken } = z.object({ deviceToken: z.string().max(4096).optional() }).parse(req.body ?? {});
  if (deviceToken) await query('DELETE FROM device_tokens WHERE token = $1 AND user_id = $2', [deviceToken, req.user!.id]);
  res.status(204).end();
});
