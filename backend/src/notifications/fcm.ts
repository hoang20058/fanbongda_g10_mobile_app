import { readFileSync } from 'node:fs';
import { config } from '../config.js';
import { log } from '../util/log.js';

/**
 * Firebase Cloud Messaging — chỉ bật khi có FIREBASE_SERVICE_ACCOUNT.
 * Không cấu hình FCM thì thông báo vẫn đến ứng dụng đang mở qua WebSocket.
 */
type Messaging = {
  sendEachForMulticast(msg: any): Promise<{ responses: { success: boolean; error?: { code: string; message: string } }[] }>;
};

let messaging: Messaging | null = null;
let initTried = false;

export async function initFcm(): Promise<boolean> {
  if (initTried) return messaging !== null;
  initTried = true;
  if (!config.firebaseServiceAccount) return false;
  try {
    const { initializeApp, cert } = await import('firebase-admin/app');
    const { getMessaging } = await import('firebase-admin/messaging');
    const sa = JSON.parse(readFileSync(config.firebaseServiceAccount, 'utf8'));
    const app = initializeApp({ credential: cert(sa) });
    messaging = getMessaging(app) as unknown as Messaging;
    log.info('fcm', 'Đã bật Firebase Cloud Messaging');
    return true;
  } catch (e) {
    log.error('fcm', 'Không khởi tạo được Firebase — kiểm tra FIREBASE_SERVICE_ACCOUNT', e);
    return false;
  }
}

export function fcmEnabled() {
  return messaging !== null;
}

export interface PushData {
  notificationId: string;
  type: string;
  title: string;
  body: string;
  fixtureId: string;
  articleId: string;
}

/**
 * Gửi data message (ứng dụng tự hiển thị để chạm vào là mở đúng trận).
 * Trả về danh sách token không còn hợp lệ để xóa.
 */
export async function sendPush(tokens: string[], data: PushData): Promise<{ invalidTokens: string[]; failures: number }> {
  if (!messaging || tokens.length === 0) return { invalidTokens: [], failures: 0 };
  const res = await messaging.sendEachForMulticast({
    tokens,
    data: { ...data },
    android: { priority: 'high', ttl: 3600 * 1000 },
  });
  const invalidTokens: string[] = [];
  let failures = 0;
  res.responses.forEach((r, i) => {
    if (r.success) return;
    const code = r.error?.code ?? '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token') || code.includes('invalid-argument')) {
      invalidTokens.push(tokens[i]);
    } else failures++;
  });
  return { invalidTokens, failures };
}
