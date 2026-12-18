import { cache } from '../cache.js';
import { startReactionFlusher, stopReactionFlusher } from '../community/chat.js';
import { recomputeBadges, scoreFixture } from '../community/predictions.js';
import { config } from '../config.js';
import { query, queryOne } from '../db/pool.js';
import { processOutbox } from '../notifications/outbox.js';
import { scheduleReminders } from '../notifications/reminders.js';
import { resetNewsState, syncNews } from '../news/newsService.js';
import { getProvider } from '../providers/index.js';
import { saveFixtureLink } from '../providers/bsdIdentity.js';
import { BsdProvider } from '../providers/bsdProvider.js';
import { ReplayProvider } from '../providers/replay/replayProvider.js';
import { FootballProvider, NFixtureDetail, PITCHAPI_DETAIL_VERSION, QuotaExceededError } from '../providers/types.js';
import { summaryById } from '../services/fixtures.js';
import { refreshSeason } from '../services/seasonRefresh.js';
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
import { catchUpFixtures } from './catchUp.js';
import { reconcileStoredFixtures } from '../providers/fixtureDuplicates.js';
import { afterApply } from './pipeline.js';

/**
 * Worker đồng bộ chạy trong cùng tiến trình backend (mục 8).
 * Backend gọi nguồn theo nhóm trận và dùng chung kết quả cho mọi người xem.
 */

const compIds = new Map<string, { competitionId: number; seasonIds: Map<number, number>; supported: boolean }>();
const pendingDetailFetches = new Map<number, Promise<void>>();
export const workerStats = {
  lastScheduleSyncAt: null as Date | null,
  lastLiveSyncAt: null as Date | null,
  lastCatchUpError: null as string | null,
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
    providerHealth.quotaRemaining = p.quotaRemaining ?? null;
    return r;
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      providerHealth.quotaExhausted(e.message);
      log.warn('worker', `${name}: hết hạn mức API — phục vụ dữ liệu đã lưu cho tới ${providerHealth.quotaExhaustedUntil?.toISOString()}`);
    } else {
      // Hai nguồn mới có backoff riêng. Lỗi tải lịch chính không được khóa lượt cập nhật dự phòng.
      if (p.name === 'pitchapi') {
        providerHealth.lastErrorAt = new Date();
        providerHealth.lastError = (e as Error).message;
        log.warn('worker', `${name}: ${providerHealth.lastError}`);
        return undefined;
      }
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
    const seasonTables: { competitionId: string; year: number; seasonId: number; current: boolean }[] = [];
    for (const c of comps) {
      const ref = await upsertCompetition(p.name, c);
      compIds.set(c.providerId, ref);
      if (!ref.supported) continue;
      for (const s of c.seasons) {
        const seasonId = ref.seasonIds.get(s.year)!;
        const teams = await p.listTeams(c.providerId, s.year);
        await upsertSeasonTeams(p.name, seasonId, teams);
        const fixtures = await p.listFixtures(c.providerId, s.year);
        let listChanged = false;
        for (const f of fixtures) {
          if (p.name === 'pitchapi') {
            const existing = await queryOne<{ status_group: string }>(
              'SELECT status_group FROM fixtures WHERE provider = $1 AND provider_id = $2', [p.name, f.providerId],
            );
            // Lịch mùa có thể chậm hơn snapshot live. Worker chi tiết xử lý các chuyển tiếp đang đá và kết thúc.
            if (existing && (['live', 'finished'].includes(existing.status_group) ||
                (f.statusCode === 'FT' && Date.parse(f.kickoffAt) > Date.now() - 5 * 3600_000))) {
              if (f.bsdLink) await saveFixtureLink(f.providerId, f.bsdLink);
              continue;
            }
          }
          const r = await upsertFixtureBasic(p.name, f, ref.competitionId, seasonId);
          if (r.changed && (r.statusTo === 'finished' || r.statusTo === 'cancelled')) await scoreFixture(r.fixtureId);
          if (r.changed) listChanged = true;
          if (r.changed && !r.inserted) {
            const summary = await summaryById(r.fixtureId);
            if (summary) gateway.broadcastFixture(summary);
          }
        }
        if (listChanged) await cache.invalidate('fixtures:');
        if (c.hasStandings) {
          seasonTables.push({ competitionId: c.providerId, year: s.year, seasonId, current: s.current });
        }
      }
    }

    seasonTables.sort((a, b) => Number(b.current) - Number(a.current));
    for (const target of seasonTables) {
      if (p.name === 'replay') {
        const rows = await p.getStandings(target.competitionId, target.year);
        if (rows) await replaceStandings(p.name, target.seasonId, rows);
      } else {
        await refreshSeason('standings', target, { wait: true });
        await refreshSeason('leaders', target, { wait: true });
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

    if (p.name === 'replay') {
      const finished = await query<{ provider_id: string }>(`SELECT f.provider_id FROM current_fixtures f
        JOIN competitions c ON c.id=f.competition_id AND c.supported
        WHERE f.provider=$1 AND f.status_group='finished' AND NOT f.has_detail
        ORDER BY f.last_detail_attempt_at NULLS FIRST, f.kickoff_at DESC LIMIT 300`, [p.name]);
      if (finished.length) await applyDetails(await p.getFixtureDetails(finished.map((f) => f.provider_id)));
    }
    workerStats.lastScheduleSyncAt = new Date();
  });
}


// Lần nhập đầu của trận đã kết thúc không tạo thông báo. PitchAPI xử lý nền theo lượt từng mùa.
async function backfillFinishedFixtures(p: FootballProvider) {
  const backfill = await query<{ provider_id: string }>(
      `WITH candidates AS (
         SELECT f.provider_id, f.kickoff_at, f.last_detail_attempt_at,
           row_number() OVER (PARTITION BY f.season_id ORDER BY f.last_detail_attempt_at NULLS FIRST, f.kickoff_at DESC) AS season_order
         FROM current_fixtures f JOIN competitions c ON c.id = f.competition_id AND c.supported
       WHERE f.provider = $1 AND f.status_group = 'finished'
         AND (NOT f.has_detail OR f.detail_format_version < $2)
         AND (f.last_detail_attempt_at IS NULL OR f.last_detail_attempt_at < now() - interval '24 hours')
         AND f.season_id IN (SELECT recent.id FROM seasons recent WHERE recent.competition_id = c.id ORDER BY recent.is_current DESC, recent.year DESC LIMIT 2)
       ) SELECT provider_id FROM candidates
       ORDER BY season_order, last_detail_attempt_at NULLS FIRST, kickoff_at DESC LIMIT 8`,
    [p.name, PITCHAPI_DETAIL_VERSION],
  );
  for (const { provider_id: id } of backfill) {
    if (p.quotaRemaining != null && p.quotaRemaining <= 100) break;
    const claimed = await queryOne(`UPDATE fixtures SET last_detail_attempt_at = now()
      WHERE provider = $1 AND provider_id = $2 AND detail_format_version < $3
        AND (last_detail_attempt_at IS NULL OR last_detail_attempt_at < now() - interval '24 hours')
      RETURNING id`, [p.name, id, PITCHAPI_DETAIL_VERSION]);
    if (!claimed) continue;
    await guarded('backfillFixtures', async () => applyDetails(await p.getFixtureDetails([id])));
  }
}

/** Hồ sơ được làm giàu từ nguồn theo từng nhóm nhỏ, độc lập với luồng tỉ số trực tiếp. */
async function syncPlayerProfiles() {
  const provider = getProvider();
  if (!provider.getPlayerProfile) return;
  const rows = await query<{ id: number; provider_id: string }>(
    `SELECT p.id, p.provider_id FROM players p
     WHERE p.provider = $1 AND (p.profile_checked_at IS NULL OR p.profile_checked_at < now() - interval '14 days')
     ORDER BY p.profile_checked_at NULLS FIRST, p.id DESC LIMIT 10`, [provider.name],
  );
  for (const player of rows) {
    // Ưu tiên ngân sách của nguồn cho lịch và tỉ số.
    if (provider.quotaRemaining != null && provider.quotaRemaining <= 40) break;
    const info = await provider.getPlayerProfile(player.provider_id);
    await query(`UPDATE players SET photo_url = COALESCE(photo_url, $2), number = COALESCE($3, number),
      position = COALESCE($4, position), nationality = COALESCE($5, nationality), profile_checked_at = now() WHERE id = $1`,
    [player.id, info?.photoUrl, info?.number, info?.position, info?.nationality]);
  }
}

/** Trận đang/sắp diễn ra: lấy chi tiết theo chu kỳ ngắn, gom nhiều trận một lần gọi. */
let liveSync: Promise<void> | undefined;
let lastLiveAttempt = 0;

export function syncLive(): Promise<void> {
  if (!liveSync) {
    lastLiveAttempt = Date.now();
    liveSync = runLiveSync().finally(() => { liveSync = undefined; });
  }
  return liveSync;
}

export async function refreshLiveForView() {
  if (getProvider().name === 'replay' || config.disableSchedulers) return;
  const interval = config.pollLiveSeconds * 1000;
  const pending = liveSync ?? (Date.now() - lastLiveAttempt >= interval ? syncLive() : null);
  if (!pending) return;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([pending, new Promise<void>((resolve) => { timeout = setTimeout(resolve, 2000); })]);
  if (timeout) clearTimeout(timeout);
}

async function runLiveSync(): Promise<void> {
  const p = getProvider();
  await guarded('syncLive', async () => {
    const rows = await query<{ provider_id: string }>(
      `SELECT f.provider_id FROM current_fixtures f JOIN competitions c ON c.id = f.competition_id AND c.supported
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

/** Bổ sung chi tiết khi mở trận chưa tải hoặc trận PitchAPI lưu bằng định dạng cũ. */
export function fetchDetailNow(fixtureId: number): Promise<void> {
  const pending = pendingDetailFetches.get(fixtureId);
  if (pending) return pending;
  const request = fetchMissingDetail(fixtureId).finally(() => pendingDetailFetches.delete(fixtureId));
  pendingDetailFetches.set(fixtureId, request);
  return request;
}

async function fetchMissingDetail(fixtureId: number): Promise<void> {
  const p = getProvider();
  const f = await queryOne<{ provider_id: string }>(p.name === 'pitchapi' ? `
    UPDATE fixtures SET last_detail_attempt_at = now()
    WHERE id = $1 AND provider = 'pitchapi' AND status_group <> 'scheduled'
      AND (NOT has_detail OR (status_group = 'finished' AND detail_format_version < $2))
      AND (last_detail_attempt_at IS NULL OR last_detail_attempt_at < now() - interval '5 minutes')
    RETURNING provider_id` : `
    SELECT provider_id FROM fixtures WHERE id = $1 AND provider = $2 AND NOT has_detail`,
  [fixtureId, p.name === 'pitchapi' ? PITCHAPI_DETAIL_VERSION : p.name]);
  if (!f) return;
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
  const provider = getProvider();
  if (provider instanceof ReplayProvider) {
    // Mỗi lần khởi động là một lần phát lại mới
    await resetReplay();
  }
  if (provider instanceof BsdProvider && await reconcileStoredFixtures()) await cache.invalidate('fixtures:');
  const runSchedule = every('schedule', config.pollScheduleSeconds * 1000, syncSchedule);
  const runLive = every('live', config.pollLiveSeconds * 1000, syncLive);
  every('reminders', 30_000, () => scheduleReminders());
  every('outbox', 2_000, () => processOutbox());
  const runNews = every('news', config.news.pollSeconds * 1000, () => syncNews());
  if (provider instanceof BsdProvider && provider.configured) {
    let nextCatchUpAt = 0;
    const runCatchUp = every('catchUpFixtures', 60_000, async () => {
      if (Date.now() < nextCatchUpAt) return;
      try {
        const result = await catchUpFixtures(provider);
        if (!result) return;
        workerStats.lastCatchUpError = null;
        nextCatchUpAt = Date.now() + config.pollScheduleSeconds * 1000;
        log.info('worker', `Đồng bộ bù BSD đến ${result.through.toISOString()}, cập nhật ${result.changed} trận`);
      } catch (error) {
        workerStats.lastCatchUpError = (error as Error).message;
        throw error;
      }
    });
    void runCatchUp().then(runSchedule);
  } else if (!(provider instanceof ReplayProvider)) {
    void runSchedule();
  }
  if (!(provider instanceof ReplayProvider)) {
    void runLive();
    void runNews();
  }
  if (provider.name === 'pitchapi') {
    void every('backfillFixtures', config.pollScheduleSeconds * 1000, () => backfillFinishedFixtures(provider))();
  }
  if (getProvider().getPlayerProfile) {
    void every('playerProfiles', 300_000, () => guarded('syncPlayerProfiles', syncPlayerProfiles))();
  }
  startReactionFlusher();
  void scheduleReminders();
  log.info('worker', `Worker đã chạy (chế độ ${config.dataMode}, chu kỳ trực tiếp ${config.pollLiveSeconds}s)`);
}

export function stopWorkers() {
  timers.splice(0).forEach(clearInterval);
  stopReactionFlusher();
}
