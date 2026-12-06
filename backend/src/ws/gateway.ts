import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyToken } from '../auth/auth.js';
import { config } from '../config.js';
import type { FixtureSummaryDTO } from '../services/fixtures.js';
import { log } from '../util/log.js';

/**
 * WebSocket Gateway (mục 8). Mobile tải trạng thái ban đầu qua REST rồi đăng ký nhận
 * cập nhật cho các trận đang xem. WebSocket chỉ giảm việc mobile hỏi lại backend;
 * backend vẫn tự lấy dữ liệu từ nguồn theo chu kỳ.
 *
 * Client → server:  {type:"subscribe", fixtureIds:[...]} | {type:"unsubscribe", fixtureIds:[...]} | {type:"ping"}
 * Server → client:  hello | fixture_update | analysis_ready | notification | pong
 */

interface Client {
  ws: WebSocket;
  userId: number | null;
  fixtures: Set<number>;
  alive: boolean;
}

const clients = new Set<Client>();
let wss: WebSocketServer | null = null;
let heartbeat: NodeJS.Timeout | null = null;

function send(c: Client, payload: unknown) {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(payload));
}

export const gateway = {
  attach(server: Server) {
    wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const token = url.searchParams.get('token');
      const user = token ? verifyToken(token) : null;
      const client: Client = { ws, userId: user?.id ?? null, fixtures: new Set(), alive: true };
      clients.add(client);
      send(client, { type: 'hello', serverTime: new Date().toISOString(), dataMode: config.dataMode, authenticated: !!user });

      ws.on('pong', () => (client.alive = true));
      ws.on('message', (raw) => {
        let msg: any;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        const ids: number[] = Array.isArray(msg?.fixtureIds) ? msg.fixtureIds.map(Number).filter(Number.isFinite).slice(0, 200) : [];
        if (msg?.type === 'subscribe') ids.forEach((id) => client.fixtures.add(id));
        else if (msg?.type === 'unsubscribe') ids.forEach((id) => client.fixtures.delete(id));
        else if (msg?.type === 'ping') send(client, { type: 'pong', serverTime: new Date().toISOString() });
      });
      ws.on('close', () => clients.delete(client));
      ws.on('error', () => clients.delete(client));
    });

    heartbeat = setInterval(() => {
      for (const c of clients) {
        if (!c.alive) {
          c.ws.terminate();
          clients.delete(c);
          continue;
        }
        c.alive = false;
        c.ws.ping();
      }
    }, 25_000);
    log.info('ws', 'WebSocket gateway sẵn sàng tại /ws');
  },

  broadcastFixture(summary: FixtureSummaryDTO, archiveDemo = false) {
    const payload = { type: 'fixture_update', fixture: summary, version: summary.version, sentAt: new Date().toISOString() };
    for (const c of clients) if (archiveDemo || c.fixtures.has(summary.id)) send(c, payload);
  },

  /** Phát tới mọi kết nối đang xem trận (phòng thảo luận, reaction, bình chọn…). */
  broadcastToFixture(fixtureId: number, payload: unknown) {
    for (const c of clients) if (c.fixtures.has(fixtureId)) send(c, payload);
  },

  broadcastAnalysisReady(fixtureId: number) {
    for (const c of clients) if (c.fixtures.has(fixtureId)) send(c, { type: 'analysis_ready', fixtureId });
  },

  /** Trả về số kết nối đã nhận (dùng khi ứng dụng đang mở mà chưa cấu hình FCM). */
  sendToUser(userId: number, payload: unknown): number {
    let n = 0;
    for (const c of clients) {
      if (c.userId === userId) {
        send(c, payload);
        n++;
      }
    }
    return n;
  },

  stats() {
    return { connections: clients.size, authenticated: [...clients].filter((c) => c.userId !== null).length };
  },

  close() {
    if (heartbeat) clearInterval(heartbeat);
    for (const c of clients) c.ws.terminate();
    clients.clear();
    wss?.close();
  },
};
