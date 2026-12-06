import { cache } from '../cache.js';
import { startReactionFlusher, stopReactionFlusher } from '../community/chat.js';
import { recomputeBadges, scoreFixture } from '../community/predictions.js';
import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { processOutbox } from '../notifications/outbox.js';
import { scheduleReminders } from '../notifications/reminders.js';
import { resetNewsState, syncNews } from '../news/newsService.js';
import { getProvider } from '../providers/index.js';
import { ReplayProvider } from '../providers/replay/replayProvider.js';
import { NFixtureDetail, QuotaExceededError } from '../providers/types.js';
import { summaryById } from '../services/fixtures.js';
import { log } from '../util/log.js';
import { foldVi } from '../util/text.js';
import { gateway } from '../ws/gateway.js';
import {
  applyFixtureDetail,
  clearIdCaches,
  replaceStandings,
  upsertCompetition,
  upsertFixtureBasic,
  upsertSeasonTeams,
  upsertSquad,
} from './fixtureSync.js';
import { providerHealth } from './health.js';
import { afterApply } from './pipeline.js';

/**
 * Worker đồng bộ chạy trong cùng tiến trình backend (mục 8).
 * Backend gọi nguồn theo nhóm trận và dùng chung kết quả cho mọi người xem.
 */

const compIds = new Map<string, { competitionId: number; seasonIds: Map<number, number>; supported: boolean }>();
export const workerStats = {
  lastScheduleSyncAt: null as Date | null,
  lastLiveSyncAt: null as Date | null,
  liveFixturesTracked: 0,
  detailsApplied: 0,
  duplicatesCollapsed: 0,
  eventsCancelled: 0,
  eventsCorrected: 0,
};

async function guarded<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  const p = getProvider();
  if (providerHealth.isQuotaExhausted()) return undefined;
  if (providerHealth.inBackoff()) return undefined;
  try {
    const r = await fn();
    providerHealth.success();
    if (p.name === 'api-football') providerHealth.quotaRemaining = (p as any).quotaRemaining ?? null;
    return r;
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      providerHealth.quotaExhausted(e.message);
      log.warn('worker', `${name}: hết hạn mức API — phục vụ dữ liệu đã lưu cho tới ${providerHealth.quotaExhaustedUntil?.toISOString()}`);
    } else {
      providerHealth.failure((e as Error).message);
      log.error('worker', `${name} lỗi — thử lại sau ${providerHealth.backoffUntil?.toISOString()}`, e);
    }
    return undefined;
  }
}

async function competitionRef(providerId: string, seasonYear: number) {
  const p = getProvider();
  let c = compIds.get(providerId);
  if (!c) {
    const row = await queryOne<{ id: number; supported: boolean }>('SELECT id, supported FROM competitions WHERE provider=$1 AND provider_id=$2', [p.name, providerId]);
    if (!row) return null;
    c = { competitionId: row.id, seasonIds: new Map(), supported: row.supported };
    compIds.set(providerId, c);
  }
  let seasonId = c.seasonIds.get(seasonYear) ?? null;
  if (seasonId === null) {
    const s = await queryOne<{ id: number }>('SELECT id FROM seasons WHERE competition_id=$1 AND year=$2', [c.competitionId, seasonYear]);
    seasonId = s?.id ?? null;
    if (seasonId) c.seasonIds.set(seasonYear, seasonId);
  }
  return { competitionId: c.competitionId, seasonId };
}

export async function applyDetails(details: NFixtureDetail[]) {
  const p = getProvider();
  for (const d of details) {
    const ref = await competitionRef(d.fixture.competitionProviderId, d.fixture.seasonYear);
    if (!ref) continue;
    const r = await applyFixtureDetail(p.name, d, ref.competitionId, ref.seasonId, p.ratingSourceLabel, p.coordinatesLabel ?? null);
    workerStats.detailsApplied++;
    workerStats.duplicatesCollapsed += r.duplicatesCollapsed;
    workerStats.eventsCancelled += r.cancelledEvents.length;
    workerStats.eventsCorrected += r.correctedEvents.length;
    await afterApply(r);
  }
}

/** Lịch thi đấu, đội, bảng xếp hạng, danh sách cầu thủ + bổ sung chi tiết trận cũ. */
export async function syncSchedule(): Promise<void> {
  const p = getProvider();
  await guarded('syncSchedule', async () => {
    const comps = await p.listCompetitions();
    for (const c of comps) {
      const ref = await upsertCompetition(p.name, c);
      compIds.set(c.providerId, ref);
      if (!ref.supported) continue;
      for (const s of c.seasons) {
        const seasonId = ref.seasonIds.get(s.year)!;
        const teams = await p.listTeams(c.providerId, s.year);
        await upsertSeasonTeams(p.name, seasonId, teams);
        const fixtures = await p.listFixtures(c.providerId, s.year);
        let changedCount = 0;
        for (const f of fixtures) {
          const r = await upsertFixtureBasic(p.name, f, ref.competitionId, seasonId);
          if (r.changed && (r.statusTo === 'finished' || r.statusTo === 'cancelled')) await scoreFixture(r.fixtureId);
          if (r.changed && !r.inserted) {
            changedCount++;
            const summary = await summaryById(r.fixtureId);
            if (summary) gateway.broadcastFixture(summary);
          }
        }
        if (changedCount) await cache.invalidate('fixtures:');
        if (c.hasStandings) {
          const rows = await p.getStandings(c.providerId, s.year);
          if (rows) await replaceStandings(p.name, seasonId, rows);
        }
      }
    }

    // Bổ sung tên bỏ dấu cho cầu thủ nhập trước khi có tính năng tìm cầu thủ (FR05 P1)
    const unnamed = await query<{ id: number; name: string }>(`SELECT id, name FROM players WHERE search_name = '' LIMIT 2000`);
    for (const pl of unnamed) await query('UPDATE players SET search_name = $2 WHERE id = $1', [pl.id, foldVi(pl.name)]);

    // Danh sách cầu thủ: chỉ lấy cho đội chưa có (tiết kiệm hạn mức)
    const missingSquads = await query<{ id: number; provider_id: string }>(
      `SELECT t.id, t.provider_id FROM teams t WHERE t.provider = $1
       AND NOT EXISTS (SELECT 1 FROM players p WHERE p.team_id = t.id) ORDER BY t.id LIMIT $2`,
      [p.name, p.name === 'replay' ? 100 : 5],
    );
    for (const t of missingSquads) {
      const squad = await p.getSquad(t.provider_id);
      if (squad) await upsertSquad(p.name, t.id, squad);
    }

    // Bổ sung chi tiết cho trận đã kết thúc (lần đầu nhập → không tạo thông báo)
    const backfill = await query<{ provider_id: string }>(
      `SELECT f.provider_id FROM fixtures f JOIN competitions c ON c.id = f.competition_id AND c.supported
       WHERE f.provider = $1 AND f.status_group = 'finished' AND NOT f.has_detail
       ORDER BY f.kickoff_at DESC LIMIT $2`,
      [p.name, p.name === 'replay' ? 300 : 20],
    );
    if (backfill.length) await applyDetails(await p.getFixtureDetails(backfill.map((b) => b.provider_id)));
    workerStats.lastScheduleSyncAt = new Date();
  });
}

/** Trận đang/sắp diễn ra: lấy chi tiết theo chu kỳ ngắn, gom nhiều trận một lần gọi. */
export async function syncLive(): Promise<void> {
  const p = getProvider();
  await guarded('syncLive', async () => {
    const rows = await query<{ provider_id: string }>(
      `SELECT f.provider_id FROM fixtures f JOIN competitions c ON c.id = f.competition_id AND c.supported
       WHERE f.provider = $1 AND (
         f.status_group = 'live'
         OR (f.status_group = 'scheduled' AND f.kickoff_at BETWEEN now() - interval '3 hours' AND now() + interval '70 minutes')
         -- vừa kết thúc: theo dõi thêm ít phút để nhận đính chính của nguồn (BR03)
         OR (f.status_group = 'finished' AND f.kickoff_at > now() - interval '5 hours' AND f.changed_at > now() - interval '10 minutes')
       )`,
      [p.name],
    );
    workerStats.liveFixturesTracked = rows.length;
    if (rows.length) await applyDetails(await p.getFixtureDetails(rows.map((r) => r.provider_id)));
    workerStats.lastLiveSyncAt = new Date();
  });
}

/** Lấy chi tiết ngay khi người dùng mở một trận chưa có chi tiết (ví dụ trận cũ). */
export async function fetchDetailNow(fixtureId: number): Promise<void> {
  const f = await queryOne<{ provider_id: string; provider: string; has_detail: boolean }>(
    'SELECT provider_id, provider, has_detail FROM fixtures WHERE id = $1',
    [fixtureId],
  );
  const p = getProvider();
  if (!f || f.has_detail || f.provider !== p.name) return;
  await guarded('fetchDetailNow', async () => applyDetails(await p.getFixtureDetails([f.provider_id])));
}

/** Phát lại dữ liệu mô phỏng từ đầu — xóa diễn biến cũ để không sinh thông báo "hủy bàn" giả. */
export async function resetReplay(): Promise<void> {
  const p = getProvider();
  if (!(p instanceof ReplayProvider)) throw new Error('Chỉ dùng được ở chế độ dữ liệu mô phỏng');
  p.restart();
  await query(
    `WITH r AS (SELECT id FROM fixtures WHERE provider = 'replay')
     , d1 AS (DELETE FROM match_events WHERE fixture_id IN (SELECT id FROM r))
     , d2 AS (DELETE FROM team_match_stats WHERE fixture_id IN (SELECT id FROM r))
     , d3 AS (DELETE FROM fixture_lineups WHERE fixture_id IN (SELECT id FROM r))
     , d4 AS (DELETE FROM match_snapshots WHERE fixture_id IN (SELECT id FROM r))
     , d5 AS (DELETE FROM analyses WHERE fixture_id IN (SELECT id FROM r))
     , d6 AS (DELETE FROM notifications WHERE fixture_id IN (SELECT id FROM r))
     , d7 AS (DELETE FROM player_match_stats WHERE fixture_id IN (SELECT id FROM r))
     , d8 AS (DELETE FROM chat_messages WHERE fixture_id IN (SELECT id FROM r))
     , d9 AS (DELETE FROM reaction_aggregates WHERE fixture_id IN (SELECT id FROM r))
     , d10 AS (DELETE FROM predictions WHERE fixture_id IN (SELECT id FROM r))
     , d11 AS (DELETE FROM player_votes WHERE fixture_id IN (SELECT id FROM r))
     , d12 AS (DELETE FROM source_predictions WHERE fixture_id IN (SELECT id FROM r))
     , d13 AS (DELETE FROM stat_questions WHERE fixture_id IN (SELECT id FROM r))
     , d14 AS (DELETE FROM match_reviews WHERE fixture_id IN (SELECT id FROM r))
     , d15 AS (DELETE FROM match_shots WHERE fixture_id IN (SELECT id FROM r))
     , d16 AS (DELETE FROM player_heatmaps WHERE fixture_id IN (SELECT id FROM r))
     , d17 AS (DELETE FROM news_articles WHERE provider = 'replay')
     UPDATE fixtures SET snapshot_hash = NULL, has_detail = FALSE, started_at = NULL, finished_at = NULL, result_key = NULL,
       stats_available = FALSE, lineups_available = FALSE, coords_source = NULL WHERE id IN (SELECT id FROM r)`,
    // Giữ nguyên data_version (chỉ tăng) để ứng dụng đang mở nhận ra phiên bản mới và tải lại
  );
  // Dữ liệu cộng đồng của các trận mô phỏng đã bị xóa → cập nhật lại huy hiệu theo tổng điểm còn lại
  await recomputeBadges((await query<{ user_id: number }>('SELECT DISTINCT user_id FROM badges')).map((r) => r.user_id));
  providerHealth.reset();
  clearIdCaches();
  compIds.clear();
  await cache.invalidate('');
  await syncSchedule();
  await syncLive();
  // Bản tin mô phỏng của lần phát lại mới: lần đồng bộ đầu chỉ nạp tin, không gửi thông báo dồn
  resetNewsState();
  await syncNews();
}

const timers: NodeJS.Timeout[] = [];
const running = new Set<string>();

function every(name: string, ms: number, fn: () => Promise<unknown>) {
  const run = async () => {
    if (running.has(name)) return; // không chạy chồng
    running.add(name);
    try {
      await fn();
    } catch (e) {
      log.error('worker', `${name} lỗi`, e);
    } finally {
      running.delete(name);
    }
  };
  timers.push(setInterval(run, ms));
  return run;
}

export async function startWorkers() {
  if (config.disableSchedulers) return;
  if (getProvider() instanceof ReplayProvider) {
    // Mỗi lần khởi động là một lần phát lại mới
    await resetReplay();
  } else {
    await syncSchedule();
    await syncLive();
    await syncNews();
  }
  every('schedule', config.pollScheduleSeconds * 1000, syncSchedule);
  every('live', config.pollLiveSeconds * 1000, syncLive);
  every('reminders', 30_000, () => scheduleReminders());
  every('outbox', 2_000, () => processOutbox());
  every('news', config.news.pollSeconds * 1000, () => syncNews());
  startReactionFlusher();
  void scheduleReminders();
  log.info('worker', `Worker đã chạy (chế độ ${config.dataMode}, chu kỳ trực tiếp ${config.pollLiveSeconds}s)`);
}

export function stopWorkers() {
  timers.splice(0).forEach(clearInterval);
  stopReactionFlusher();
}
