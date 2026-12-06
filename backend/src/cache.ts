import { Redis } from 'ioredis';
import { config } from './config.js';
import { log } from './util/log.js';

/**
 * Bộ nhớ đệm cho dữ liệu đọc nhiều (mục 8). Dùng Redis nếu có REDIS_URL,
 * nếu không thì dùng Map trong bộ nhớ. Redis không phải nơi duy nhất giữ dữ liệu:
 * mọi trạng thái quan trọng đã nằm trong PostgreSQL, nên mất cache chỉ làm chậm hơn.
 */
interface CacheBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  delPrefix(prefix: string): Promise<void>;
}

class MemoryCache implements CacheBackend {
  private store = new Map<string, { value: string; expires: number }>();
  async get(key: string) {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (hit.expires < Date.now()) {
      this.store.delete(key);
      return null;
    }
    return hit.value;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.store.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
    if (this.store.size > 5000) {
      const now = Date.now();
      for (const [k, v] of this.store) if (v.expires < now) this.store.delete(k);
    }
  }
  async delPrefix(prefix: string) {
    for (const k of this.store.keys()) if (k.startsWith(prefix)) this.store.delete(k);
  }
}

class RedisCache implements CacheBackend {
  constructor(private redis: Redis) {}
  async get(key: string) {
    return this.redis.get(key);
  }
  async set(key: string, value: string, ttlSeconds: number) {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }
  async delPrefix(prefix: string) {
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) await this.redis.del(...keys);
    } while (cursor !== '0');
  }
}

let backend: CacheBackend = new MemoryCache();
let redisClient: Redis | null = null;
let kind: 'memory' | 'redis' = 'memory';

export function cacheKind() {
  return kind;
}

export async function initCache(): Promise<string> {
  if (!config.redisUrl) return kind;
  const client = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  let warned = false;
  client.on('error', (e: Error) => {
    if (!warned) log.warn('cache', `Redis lỗi: ${e.message}`);
    warned = true;
  });
  try {
    await client.connect();
    redisClient = client;
    backend = new RedisCache(client);
    kind = 'redis';
  } catch (e) {
    client.disconnect(); // ngừng tự kết nối lại để không làm nhiễu log
    log.warn('cache', 'Không kết nối được Redis — dùng cache trong bộ nhớ', (e as Error).message);
  }
  return kind;
}

export async function closeCache() {
  if (redisClient) await redisClient.quit().catch(() => undefined);
}

/** Bỏ qua lỗi cache: cache hỏng không được làm hỏng API. */
export const cache = {
  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await backend.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  async setJson(key: string, value: unknown, ttlSeconds: number) {
    try {
      await backend.set(key, JSON.stringify(value), ttlSeconds);
    } catch {
      /* bỏ qua */
    }
  },
  async invalidate(prefix: string) {
    try {
      await backend.delPrefix(prefix);
    } catch {
      /* bỏ qua */
    }
  },
};
