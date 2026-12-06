import { query } from '../db/pool.js';
import { log } from '../util/log.js';
import { ProviderError } from './types.js';

export class SourceHttpError extends ProviderError {
  constructor(readonly status: number, readonly code: string, readonly source: string) {
    super(`${source}: HTTP ${status} (${code})`);
  }
}

export class ProviderHttp {
  quotaRemaining: number | null = null;
  private retryAt = 0;
  private blocked: SourceHttpError | undefined;
  private slot = 0;
  private readonly recentSlots: number[] = [];

  constructor(private source: string, private base: string, private key: string, private spacingMs: number,
    private auth: 'token' | 'api-key' = 'api-key', private perMinute?: number) {}

  async get<T>(path: string, parameters: Record<string, string> = {}, revalidate = false): Promise<{ data: T; meta?: Record<string, unknown>; stale: boolean }> {
    if (!this.key) throw new SourceHttpError(401, 'KEY_NOT_CONFIGURED', this.source);
    if (this.retryAt > Date.now() && this.blocked) throw this.blocked;
    const quotaSlot = this.perMinute && this.recentSlots.length === this.perMinute ? this.recentSlots[0] + 61_000 : 0;
    const slot = Math.max(Date.now(), this.slot, quotaSlot);
    if (slot - Date.now() > 2000) throw new SourceHttpError(429, 'LOCAL_RATE_LIMIT', this.source);
    if (this.perMinute) {
      if (this.recentSlots.length === this.perMinute) this.recentSlots.shift();
      this.recentSlots.push(slot);
    }
    this.slot = slot + this.spacingMs;
    if (slot > Date.now()) await new Promise<void>((resolve) => setTimeout(resolve, slot - Date.now()));
    if (this.retryAt > Date.now() && this.blocked) throw this.blocked;
    const url = new URL(this.base + path);
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
    const started = Date.now();
    let status: number | null = null;
    let error: string | null = null;
    try {
      const headers: Record<string, string> = this.auth === 'token' ? { Authorization: `Token ${this.key}` } : { 'X-Api-Key': this.key };
      if (revalidate) headers['Cache-Control'] = 'no-cache';
      const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
      status = response.status;
      const remaining = response.headers.get('x-quota-remaining') ?? response.headers.get('ratelimit')?.match(/(?:^|;)\s*r=(\d+)(?:;|,|$)/i)?.[1];
      if (remaining !== null && Number.isFinite(Number(remaining))) this.quotaRemaining = Number(remaining);
      const body = await response.json().catch(() => null) as { data?: T; meta?: Record<string, unknown>; error?: { code?: string } } | null;
      if (!response.ok || !body || typeof body !== 'object' || body.error || (this.auth === 'api-key' && !('data' in body))) {
        const raw = body?.error?.code ?? (body as { code?: unknown } | null)?.code;
        const code = typeof raw === 'string' && /^[a-z0-9_]{1,64}$/i.test(raw) ? raw : 'REQUEST_FAILED';
        const failure = new SourceHttpError(response.ok ? 503 : status, code, this.source);
        if (status === 429) {
          const retry = response.headers.get('retry-after');
          const numeric = Number(retry);
          const wait = !retry ? 60_000 : Number.isFinite(numeric) ? numeric * 1000 : Date.parse(retry) - Date.now();
          this.retryAt = Date.now() + (Number.isFinite(wait) ? Math.max(1000, wait) : 60_000);
          this.blocked = failure;
        }
        throw failure;
      }
      return { data: (this.auth === 'token' ? body : body.data) as T, meta: body.meta,
        stale: (response.headers.get('x-cache-status') ?? response.headers.get('x-cache'))?.toUpperCase() === 'STALE' };
    } catch (cause) {
      const failure = cause instanceof SourceHttpError ? cause : new SourceHttpError(status ?? 503, 'TRANSPORT_OR_INVALID_JSON', this.source);
      if (failure.status >= 500) {
        this.retryAt = Date.now() + 15_000;
        this.blocked = failure;
      }
      error = failure.message;
      throw failure;
    } finally {
      await query(`INSERT INTO api_call_log (provider, endpoint, ok, status_code, quota_remaining, duration_ms, error)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [this.source, path, error === null, status, this.quotaRemaining, Date.now() - started, error])
        .catch(() => log.warn('providers', 'Không ghi được nhật ký gọi nguồn'));
    }
  }

  async optional<T>(path: string, statuses = [404], parameters: Record<string, string> = {}): Promise<T | null> {
    try {
      const result = await this.get<T>(path, parameters);
      return result.stale ? null : result.data;
    } catch (error) {
      if (error instanceof SourceHttpError && statuses.includes(error.status)) return null;
      throw error;
    }
  }
}
