import { createHash } from 'node:crypto';

/** Bỏ dấu tiếng Việt, chữ thường — dùng cho tìm kiếm (gõ "song hong" vẫn ra "Sông Hồng"). */
export function foldVi(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function sha1(s: string): string {
  return createHash('sha1').update(s).digest('hex');
}

/** JSON có thứ tự khóa ổn định để băm snapshot. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

/** "Regular Season - 8" → "Vòng 8"; các vòng cúp phổ biến → tiếng Việt. */
export function roundLabel(raw: string | null): string | null {
  if (!raw) return null;
  const m = raw.match(/Regular Season\s*-\s*(\d+)/i);
  if (m) return `Vòng ${m[1]}`;
  const map: Record<string, string> = {
    'quarter-finals': 'Tứ kết',
    'semi-finals': 'Bán kết',
    final: 'Chung kết',
    'round of 16': 'Vòng 1/8',
    'round of 32': 'Vòng 1/16',
  };
  return map[raw.toLowerCase()] ?? raw;
}
