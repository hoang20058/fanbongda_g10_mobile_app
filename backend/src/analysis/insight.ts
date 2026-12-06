import { query, queryOne } from '../db/pool.js';
import { getProvider } from '../providers/index.js';
import { QuotaExceededError } from '../providers/types.js';
import { headToHead } from '../services/fixtures.js';
import { providerHealth } from '../sync/health.js';
import { HttpError, log } from '../util/log.js';

/**
 * FR13 — nhận định trước trận.
 *  - Phần nhận định là mô tả định tính từ phong độ, đối đầu, bảng xếp hạng (không tự sinh xác suất).
 *  - Phần trăm thắng/hòa/thua CHỈ hiển thị khi lấy được từ endpoint dự đoán có nguồn rõ ràng
 *    từ nhà cung cấp có dữ liệu dự đoán.
 */

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const PREDICTION_CACHE_HOURS = 12;

export async function sourcePrediction(fixtureId: number) {
  const p = getProvider();
  const f = await queryOne<{ provider_id: string; provider: string }>('SELECT provider_id, provider FROM fixtures WHERE id = $1', [fixtureId]);
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  if (!p.supportsPredictions || f.provider !== p.name) return { available: false, reason: 'not_supported' as const };

  const cached = await queryOne<any>(
    `SELECT * FROM source_predictions WHERE fixture_id = $1 AND provider = $3 AND fetched_at > now() - ($2::int * interval '1 hour')`,
    [fixtureId, PREDICTION_CACHE_HOURS, p.predictionSourceLabel ?? p.name],
  );
  let row = cached;
  if (!row && !providerHealth.isQuotaExhausted()) {
    try {
      const pred = await p.getPrediction(f.provider_id);
      row = await queryOne<any>(
        `INSERT INTO source_predictions (fixture_id, provider, available, payload, fetched_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (fixture_id) DO UPDATE SET provider = EXCLUDED.provider, available = EXCLUDED.available, payload = EXCLUDED.payload, fetched_at = now()
         RETURNING *`,
        [fixtureId, p.predictionSourceLabel ?? p.name, pred !== null, pred ? JSON.stringify(pred) : null],
      );
    } catch (e) {
      if (e instanceof QuotaExceededError) providerHealth.quotaExhausted(e.message);
      log.warn('insight', `Không lấy được dự đoán của nguồn cho trận #${fixtureId}`, (e as Error).message);
    }
  }
  if (!row) return { available: false, reason: 'unavailable' as const };
  if (!row.available) return { available: false, reason: 'no_data' as const };
  const d = row.payload;
  return {
    available: true,
    reason: null,
    source: p.predictionSourceLabel ?? p.name,
    percent: { home: d.percentHome, draw: d.percentDraw, away: d.percentAway },
    advice: d.advice,
    winnerName: d.winnerName,
    winnerComment: d.winnerComment,
    fetchedAt: new Date(row.fetched_at).toISOString(),
  };
}

export async function preMatchInsight(fixtureId: number) {
  const f = await queryOne<any>(
    `SELECT f.*, ht.name AS h_name, at.name AS a_name, c.has_standings FROM fixtures f
     JOIN teams ht ON ht.id = f.home_team_id JOIN teams at ON at.id = f.away_team_id
     JOIN competitions c ON c.id = f.competition_id WHERE f.id = $1`,
    [fixtureId],
  );
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  const h = (await headToHead(fixtureId))!;
  const A = f.h_name;
  const B = f.a_name;
  const sentences: string[] = [];
  const basis: string[] = [];

  const formLine = (team: string, form: typeof h.form.home) => {
    if (!form.sampleSize) return `${team} chưa có trận đã kết thúc trong dữ liệu hiện có.`;
    let gf = 0;
    let ga = 0;
    for (const m of form.matches) {
      const isHome = m.fixture.home.id === form.teamId;
      gf += (isHome ? m.fixture.score.home : m.fixture.score.away) ?? 0;
      ga += (isHome ? m.fixture.score.away : m.fixture.score.home) ?? 0;
    }
    return `${team}: thắng ${form.wins}, hòa ${form.draws}, thua ${form.losses} trong ${form.scope}; ghi ${gf} bàn, thủng lưới ${ga} (trung bình ${nf.format(gf / form.sampleSize)} bàn ghi được mỗi trận).`;
  };
  sentences.push(formLine(A, h.form.home), formLine(B, h.form.away));
  basis.push(`Phong độ: ${h.form.home.scope} của mỗi đội`);

  if (h.form.home.sampleSize && h.form.away.sampleSize) {
    const diff = h.form.home.wins - h.form.away.wins;
    sentences.push(
      diff >= 2 ? `Xét phong độ gần đây, ${A} có kết quả tốt hơn.` : diff <= -2 ? `Xét phong độ gần đây, ${B} có kết quả tốt hơn.` : 'Phong độ gần đây của hai đội khá tương đồng.',
    );
  }

  const hh = h.headToHead;
  if (hh.sampleSize) {
    sentences.push(`Đối đầu trong ${hh.scope}: ${A} thắng ${hh.homeWins}, hòa ${hh.draws}, ${B} thắng ${hh.awayWins}.`);
    basis.push(`Đối đầu: ${hh.scope}`);
  } else {
    sentences.push('Hai đội chưa gặp nhau trong dữ liệu hiện có.');
  }

  if (f.has_standings && f.season_id) {
    const rows = await query<any>('SELECT team_id, rank, points, played FROM standings WHERE season_id = $1 AND team_id = ANY($2::bigint[])', [
      f.season_id,
      [f.home_team_id, f.away_team_id],
    ]);
    const rh = rows.find((r) => r.team_id === f.home_team_id);
    const ra = rows.find((r) => r.team_id === f.away_team_id);
    if (rh && ra) {
      sentences.push(`Trên bảng xếp hạng hiện tại, ${A} đứng thứ ${rh.rank} (${rh.points} điểm sau ${rh.played} trận), ${B} đứng thứ ${ra.rank} (${ra.points} điểm sau ${ra.played} trận).`);
      basis.push('Bảng xếp hạng mùa giải hiện tại');
    }
  }

  const prediction = await sourcePrediction(fixtureId);
  if (!prediction.available) sentences.push('Nguồn dữ liệu hiện tại không cung cấp dự đoán xác suất cho trận này.');
  sentences.push('Đây là nhận định định tính từ số liệu quá khứ, không phải dự đoán kết quả trận đấu.');

  return {
    insight: { content: sentences.join(' '), basis, source: 'template' as const },
    prediction,
    generatedAt: new Date().toISOString(),
  };
}
