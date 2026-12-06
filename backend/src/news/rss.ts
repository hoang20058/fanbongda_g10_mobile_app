import { XMLParser } from 'fast-xml-parser';

/**
 * Đọc nguồn tin RSS 2.0 / Atom (Notion mục 4: "tổng hợp tin tức từ các nguồn tin đáng tin cậy").
 * Chỉ giữ tiêu đề, đoạn tóm tắt ngắn do chính nguồn đăng, ảnh minh họa và đường dẫn tới bài gốc —
 * ứng dụng không chép toàn văn bài báo; người dùng đọc bài đầy đủ trên trang của nguồn.
 */

export interface FeedItem {
  guid: string;
  title: string;
  url: string | null;
  summary: string | null;
  imageUrl: string | null;
  publishedAt: Date;
}

export const SUMMARY_MAX = 280;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '#cdata',
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
});

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Bỏ thẻ HTML, giải mã ký tự đặc biệt, gộp khoảng trắng. */
export function plainText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cắt ở ranh giới từ, thêm dấu "…" khi bị cắt. */
export function truncate(s: string, max = SUMMARY_MAX): string {
  if ([...s].length <= max) return s;
  const cut = [...s].slice(0, max).join('');
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
}

function text(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return text(node[0]);
  if (typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (o['#cdata'] !== undefined) return text(o['#cdata']);
    if (o['#text'] !== undefined) return text(o['#text']);
  }
  return '';
}

function asArray<T>(x: T | T[] | undefined | null): T[] {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}

function firstImgInHtml(html: string): string | null {
  const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  return m ? decodeEntities(m[1]) : null;
}

function safeUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  const s = u.trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

function parseDate(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Phân tích nội dung XML của một nguồn tin; trả về [] nếu không đọc được. */
export function parseFeed(xml: string, now = new Date()): FeedItem[] {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const out: FeedItem[] = [];

  // RSS 2.0
  for (const it of asArray<any>(doc?.rss?.channel?.item)) {
    const descHtml = text(it.description) || text(it['content:encoded']);
    const link = safeUrl(text(it.link));
    const guid = text(it.guid) || link || text(it.title);
    const title = plainText(text(it.title));
    if (!title || !guid) continue;
    const enclosure = asArray<any>(it.enclosure).find((e) => String(e?.['@_type'] ?? 'image').startsWith('image'));
    const media = asArray<any>(it['media:thumbnail'])[0] ?? asArray<any>(it['media:content'])[0];
    const image = safeUrl(enclosure?.['@_url']) ?? safeUrl(media?.['@_url']) ?? safeUrl(firstImgInHtml(descHtml));
    const summary = descHtml ? truncate(plainText(descHtml)) : null;
    const published = parseDate(text(it.pubDate)) ?? parseDate(text(it['dc:date'])) ?? now;
    out.push({ guid, title, url: link, summary: summary || null, imageUrl: image, publishedAt: published > now ? now : published });
  }

  // Atom
  for (const e of asArray<any>(doc?.feed?.entry)) {
    const links = asArray<any>(e.link);
    const alt = links.find((l) => !l?.['@_rel'] || l['@_rel'] === 'alternate') ?? links[0];
    const link = safeUrl(alt?.['@_href'] ?? text(alt));
    const title = plainText(text(e.title));
    const guid = text(e.id) || link || title;
    if (!title || !guid) continue;
    const html = text(e.summary) || text(e.content);
    const published = parseDate(text(e.published)) ?? parseDate(text(e.updated)) ?? now;
    out.push({
      guid,
      title,
      url: link,
      summary: html ? truncate(plainText(html)) || null : null,
      imageUrl: safeUrl(firstImgInHtml(html)),
      publishedAt: published > now ? now : published,
    });
  }
  return out;
}
