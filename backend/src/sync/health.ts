/** Trạng thái sức khỏe của nguồn dữ liệu — dùng cho trang quản trị và cờ "dữ liệu cũ" (NFR05, NFR06). */
export const providerHealth = {
  lastSuccessAt: null as Date | null,
  lastErrorAt: null as Date | null,
  lastError: null as string | null,
  quotaExhaustedUntil: null as Date | null,
  quotaRemaining: null as number | null,
  consecutiveErrors: 0,
  /** Thời điểm tạm dừng gọi nguồn sau lỗi liên tiếp (thử lại có backoff). */
  backoffUntil: null as Date | null,

  isQuotaExhausted(now = new Date()) {
    return this.quotaExhaustedUntil !== null && now < this.quotaExhaustedUntil;
  },
  inBackoff(now = new Date()) {
    return this.backoffUntil !== null && now < this.backoffUntil;
  },
  success() {
    this.lastSuccessAt = new Date();
    this.consecutiveErrors = 0;
    this.backoffUntil = null;
  },
  failure(message: string) {
    this.lastErrorAt = new Date();
    this.lastError = message;
    this.consecutiveErrors++;
    const delay = Math.min(300_000, 2000 * 2 ** Math.min(this.consecutiveErrors, 8));
    this.backoffUntil = new Date(Date.now() + delay);
  },
  quotaExhausted(message: string) {
    this.lastErrorAt = new Date();
    this.lastError = message;
    // Hạn mức API-Football tính theo ngày (UTC) → chờ sang ngày mới
    const t = new Date();
    t.setUTCHours(24, 0, 30, 0);
    this.quotaExhaustedUntil = t;
  },
  reset() {
    this.lastSuccessAt = null;
    this.lastErrorAt = null;
    this.lastError = null;
    this.quotaExhaustedUntil = null;
    this.consecutiveErrors = 0;
    this.backoffUntil = null;
  },
};
