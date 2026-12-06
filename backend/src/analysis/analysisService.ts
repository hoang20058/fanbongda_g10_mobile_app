import { query, queryOne } from '../db/pool.js';
import { log } from '../util/log.js';
import { gateway } from '../ws/gateway.js';
import { AnalysisKind, buildAnalysisInput } from './input.js';
import { generateWithLlm, llmConfigured, LlmTimeoutError, takeLlmBudget } from './llm.js';
import { renderTemplate } from './templates.js';

/**
 * FR11 — tạo nhận xét từ MỘT phiên bản dữ liệu xác định, lưu lại và dùng chung cho mọi người xem
 * cùng trận, cùng phiên bản. Bản mẫu câu luôn được tạo trước; AI (nếu có) chạy sau và
 * lỗi/quá hạn chờ không ảnh hưởng tới việc xem thống kê hay tỉ số.
 */
export async function generateAnalysis(
  fixtureId: number,
  kind: AnalysisKind,
  checkpoint = 0,
  opts: { ai?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<void> {
  const input = await buildAnalysisInput(fixtureId, kind, checkpoint);
  if (!input) return;
  const template = renderTemplate(input);
  await query(
    `INSERT INTO analyses (fixture_id, kind, checkpoint, data_version, source, status, content, input)
     VALUES ($1,$2,$3,$4,'template','ready',$5,$6)
     ON CONFLICT (fixture_id, kind, checkpoint, data_version, source) DO NOTHING`,
    [fixtureId, kind, checkpoint, input.dataVersion, template, JSON.stringify(input)],
  );
  gateway.broadcastAnalysisReady(fixtureId);

  if (opts.ai === false || !llmConfigured()) return;
  const exists = await queryOne(
    `SELECT 1 FROM analyses WHERE fixture_id=$1 AND kind=$2 AND checkpoint=$3 AND data_version=$4 AND source='ai'`,
    [fixtureId, kind, checkpoint, input.dataVersion],
  );
  if (exists) return;
  if (!takeLlmBudget()) {
    log.warn('analysis', `Đã dùng hết hạn mức AI trong giờ — trận #${fixtureId} dùng bản mẫu câu`);
    return;
  }
  try {
    const r = await generateWithLlm(input, template, opts.fetchImpl);
    await query(
      `INSERT INTO analyses (fixture_id, kind, checkpoint, data_version, source, status, content, model, input)
       VALUES ($1,$2,$3,$4,'ai','ready',$5,$6,$7) ON CONFLICT DO NOTHING`,
      [fixtureId, kind, checkpoint, input.dataVersion, r.content, r.model, JSON.stringify(input)],
    );
  } catch (e) {
    const reason = e instanceof LlmTimeoutError ? 'timeout' : (e as Error).message;
    log.warn('analysis', `AI lỗi cho trận #${fixtureId} (${kind}) — giữ bản mẫu câu`, reason);
    await query(
      `INSERT INTO analyses (fixture_id, kind, checkpoint, data_version, source, status, error, input)
       VALUES ($1,$2,$3,$4,'ai','failed',$5,$6) ON CONFLICT DO NOTHING`,
      [fixtureId, kind, checkpoint, input.dataVersion, reason, JSON.stringify(input)],
    );
  }
  gateway.broadcastAnalysisReady(fixtureId);
}

export interface AnalysisItemDTO {
  kind: AnalysisKind;
  checkpoint: number;
  source: 'ai' | 'template';
  content: string;
  model: string | null;
  dataVersion: number;
  dataUpdatedAt: string | null;
  createdAt: string;
  aiFallbackReason: string | null;
}

export async function getAnalyses(fixtureId: number): Promise<{ items: AnalysisItemDTO[]; aiConfigured: boolean; pendingReason: string | null }> {
  const f = await queryOne<any>('SELECT id, status_group, status_code, data_version, has_detail FROM fixtures WHERE id = $1', [fixtureId]);
  if (!f) return { items: [], aiConfigured: llmConfigured(), pendingReason: null };

  // Trận đã kết thúc (kể cả dữ liệu lịch sử) mà chưa có tóm tắt cho phiên bản hiện tại → tạo bản mẫu câu
  if (f.status_group === 'finished') {
    const has = await queryOne(`SELECT 1 FROM analyses WHERE fixture_id=$1 AND kind='fulltime' AND data_version=$2`, [fixtureId, f.data_version]);
    if (!has) await generateAnalysis(fixtureId, 'fulltime', 0, { ai: false });
  }

  const rows = await query<any>(
    `SELECT * FROM analyses WHERE fixture_id = $1 ORDER BY kind, checkpoint, data_version DESC, created_at DESC`,
    [fixtureId],
  );
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const k = `${r.kind}:${r.checkpoint}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const items: AnalysisItemDTO[] = [];
  for (const list of groups.values()) {
    const latestVersion = Math.max(...list.map((r) => r.data_version));
    const same = list.filter((r) => r.data_version === latestVersion);
    const ai = same.find((r) => r.source === 'ai' && r.status === 'ready');
    const aiFailed = same.find((r) => r.source === 'ai' && r.status === 'failed');
    const tpl = same.find((r) => r.source === 'template');
    const chosen = ai ?? tpl;
    if (!chosen) continue;
    items.push({
      kind: chosen.kind,
      checkpoint: chosen.checkpoint,
      source: chosen.source,
      content: chosen.content,
      model: chosen.model,
      dataVersion: chosen.data_version,
      dataUpdatedAt: chosen.input?.dataUpdatedAt ?? null,
      createdAt: new Date(chosen.created_at).toISOString(),
      aiFallbackReason: !ai && aiFailed ? (aiFailed.error === 'timeout' ? 'timeout' : 'error') : null,
    });
  }
  const order = { fulltime: 0, halftime: 1, checkpoint: 2 } as const;
  items.sort((a, b) => order[a.kind] - order[b.kind] || b.checkpoint - a.checkpoint);

  let pendingReason: string | null = null;
  if (!items.length) {
    if (f.status_group === 'scheduled') pendingReason = 'not_started';
    else if (f.status_group === 'live') pendingReason = 'waiting_halftime';
    else if (f.status_group === 'postponed' || f.status_group === 'cancelled') pendingReason = 'not_played';
  }
  return { items, aiConfigured: llmConfigured(), pendingReason };
}
