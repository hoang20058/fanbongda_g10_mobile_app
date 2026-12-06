import { createServer } from 'node:http';
import { createApp } from './app.js';
import { hashPassword } from './auth/auth.js';
import { closeCache, initCache } from './cache.js';
import { config } from './config.js';
import { migrate, pool, queryOne } from './db/pool.js';
import { startLanDiscovery } from './lanDiscovery.js';
import { initFcm } from './notifications/fcm.js';
import { archiveDemoEnabled, startArchiveDemo, stopArchiveDemo } from './services/archiveDemo.js';
import { startWorkers, stopWorkers } from './sync/worker.js';
import { log } from './util/log.js';
import { gateway } from './ws/gateway.js';

async function ensureAdmin() {
  const exists = await queryOne('SELECT 1 FROM users WHERE email = $1', [config.admin.email]);
  if (exists) return;
  await pool.query(`INSERT INTO users (email, password_hash, display_name, role, onboarded) VALUES ($1,$2,'Quản trị viên','admin',TRUE)`, [
    config.admin.email,
    await hashPassword(config.admin.password),
  ]);
  log.info('boot', `Đã tạo tài khoản quản trị ${config.admin.email}`);
}

async function main() {
  await migrate();
  await ensureAdmin();
  const cacheKind = await initCache();
  const push = archiveDemoEnabled() ? false : await initFcm();
  const app = createApp();
  const server = createServer(app);
  gateway.attach(server);
  if (archiveDemoEnabled()) await startArchiveDemo();
  await new Promise<void>((resolve) => server.listen(config.port, '0.0.0.0', resolve));
  const address = server.address();
  const stopLanDiscovery = process.env.NODE_ENV !== 'production' && address && typeof address !== 'string'
    ? startLanDiscovery(address.port)
    : undefined;
  log.info('boot', `Backend chạy tại http://localhost:${config.port} | dữ liệu: ${config.dataMode} | cache: ${cacheKind} | push: ${push ? 'FCM' : 'WebSocket'}`);
  if (!archiveDemoEnabled()) await startWorkers();

  const shutdown = async () => {
    log.info('boot', 'Đang dừng…');
    stopWorkers();
    stopArchiveDemo();
    stopLanDiscovery?.();
    gateway.close();
    server.close();
    await closeCache();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  log.error('boot', 'Không khởi động được backend', e);
  process.exit(1);
});
