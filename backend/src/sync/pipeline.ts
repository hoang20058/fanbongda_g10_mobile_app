import { generateAnalysis } from '../analysis/analysisService.js';
import { minuteText } from '../analysis/templates.js';
import { cache } from '../cache.js';
import { scoreFixture } from '../community/predictions.js';
import { query, queryOne } from '../db/pool.js';
import { notifyFollowers } from '../notifications/notify.js';
import { summaryById } from '../services/fixtures.js';
import { log } from '../util/log.js';
import { foldVi } from '../util/text.js';
import { gateway } from '../ws/gateway.js';
import { ApplyResult, EventRow } from './fixtureSync.js';

/** Các tác vụ nền được tạo ra trong lúc xử lý (để test có thể chờ). */
export const pendingTasks = new Set<Promise<unknown>>();
function track(p: Promise<unknown>) {
  pendingTasks.add(p);
  p.catch((e) => log.error('pipeline', 'Tác vụ nền lỗi', e)).finally(() => pendingTasks.delete(p));
}
export async function drainPendingTasks() {
  while (pendingTasks.size) await Promise.allSettled([...pendingTasks]);
}

const CHECKPOINTS = [15, 30, 60, 75];

/**
 * Sau khi lưu bền vững một thay đổi: tạo thông báo, phân tích, xóa cache và phát WebSocket.
 * Quy tắc tránh thông báo sai:
 *  - lần đầu nhập chi tiết một trận (khởi động lại giữa trận, nhập dữ liệu cũ) → không báo sự kiện cũ;
 *  - bàn thắng chỉ báo khi xuất hiện SỰ KIỆN bàn thắng mới, không dựa vào việc tỉ số thay đổi (BR03);
 *  - bàn thắng bị hủy chỉ báo đính chính khi tỉ số của đội đó giảm hoặc có quyết định VAR hủy bàn.
 */
export async function afterApply(r: ApplyResult): Promise<void> {
  if (!r.changed) return;
  const f = await queryOne<any>(
    `SELECT f.*, ht.name AS h_name, at.name AS a_name FROM fixtures f
     JOIN teams ht ON ht.id = f.home_team_id JOIN teams at ON at.id = f.away_team_id WHERE f.id = $1`,
    [r.fixtureId],
  );
  if (!f) return;
  const scoreLine = `${f.h_name} ${f.home_goals ?? 0}-${f.away_goals ?? 0} ${f.a_name}`;
  const teamName = (teamId: number | null) => (teamId === f.home_team_id ? f.h_name : teamId === f.away_team_id ? f.a_name : '');
  const recentKickoff = Date.now() - new Date(f.kickoff_at).getTime() < 30 * 60_000;
  const justStarted = r.statusFrom === 'scheduled' && r.statusTo === 'live';
  const justFinished = r.statusFrom === 'live' && r.statusTo === 'finished';
  const eventsNotifiable = !r.firstDetail && (r.statusTo === 'live' || justFinished);

  if (justStarted && recentKickoff) {
    await notifyFollowers(f, { type: 'kickoff', key: `kickoff:${f.id}`, pref: 'kickoff', title: 'Trận đấu bắt đầu', body: `${f.h_name} vs ${f.a_name}` });
  }

  /** Cầu thủ của sự kiện (để báo cho người theo dõi cầu thủ — Notion: "follow cầu thủ, thông báo ngay khi có thông tin mới"). */
  const playerIdsOf = async (e: EventRow): Promise<number[]> => {
    if (!e.player_name || !e.team_id) return [];
    const rows = await query<{ id: number }>('SELECT id FROM players WHERE team_id = $1 AND search_name = $2', [e.team_id, foldVi(e.player_name)]);
    return rows.map((x) => x.id);
  };

  if (eventsNotifiable) {
    for (const e of r.newEvents) {
      if (e.type === 'GOAL' && e.detail !== 'MISSED_PENALTY') {
        const how = e.detail === 'PENALTY_GOAL' ? ' từ chấm phạt đền' : e.detail === 'OWN_GOAL' ? ' (phản lưới nhà)' : '';
        await notifyFollowers(f, {
          type: 'goal',
          key: `goal:${f.id}:${e.id}`,
          pref: 'goal',
          title: `⚽ VÀO! ${scoreLine}`,
          body: `${e.player_name ?? 'Cầu thủ'} (${teamName(e.team_id)}) ghi bàn phút ${minuteText(e.minute, e.extra_minute)}${how}`,
          playerIds: e.detail === 'OWN_GOAL' ? [] : await playerIdsOf(e),
        });
      } else if (e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW')) {
        await notifyFollowers(f, {
          type: 'red_card',
          key: `red:${f.id}:${e.id}`,
          pref: 'red_card',
          title: `🟥 Thẻ đỏ: ${e.player_name ?? 'Cầu thủ'} (${teamName(e.team_id)})`,
          body: `Phút ${minuteText(e.minute, e.extra_minute)}${e.detail === 'SECOND_YELLOW' ? ' — thẻ vàng thứ hai' : ''} • ${scoreLine}`,
          playerIds: await playerIdsOf(e),
        });
      }
    }
    const varCancelled = r.newEvents.some((e) => e.type === 'VAR' && e.detail === 'VAR_GOAL_CANCELLED');
    for (const e of r.cancelledEvents) {
      if (!isScoringGoal(e)) continue;
      const benefitsHome = e.detail === 'OWN_GOAL' ? e.team_id === f.away_team_id : e.team_id === f.home_team_id;
      const before = benefitsHome ? r.scoreBefore[0] : r.scoreBefore[1];
      const after = benefitsHome ? r.scoreAfter[0] : r.scoreAfter[1];
      const decreased = before !== null && after !== null && after < before;
      if (!decreased && !varCancelled) continue;
      await notifyFollowers(f, {
        type: 'goal_cancelled',
        key: `goal_cancelled:${f.id}:${e.id}`,
        pref: 'goal',
        title: 'Đính chính: bàn thắng bị hủy',
        body: `Bàn thắng của ${e.player_name ?? 'cầu thủ'} phút ${minuteText(e.minute, e.extra_minute)} không được công nhận. Tỉ số hiện tại: ${scoreLine}`,
        playerIds: e.detail === 'OWN_GOAL' ? [] : await playerIdsOf(e),
      });
    }
  }

  if (justFinished) {
    await notifyFollowers(f, { type: 'full_time', key: `full_time:${f.id}`, pref: 'full_time', title: 'Kết thúc trận', body: scoreLine });
  }

  // Phân tích theo mốc (FR11)
  if (r.statusCodeTo === 'HT' && r.statusCodeFrom !== 'HT') track(generateAnalysis(f.id, 'halftime'));
  if (justFinished) track(generateAnalysis(f.id, 'fulltime'));
  if (r.statusTo === 'live' && r.elapsedFrom !== null && r.elapsedTo !== null) {
    const mark = CHECKPOINTS.find((m) => r.elapsedFrom! < m && r.elapsedTo! >= m);
    if (mark && (await significantSinceLastAnalysis(f.id))) track(generateAnalysis(f.id, 'checkpoint', mark));
  }

  // BR05: chấm dự đoán khi có kết quả hoàn tất (hoặc chấm lại khi nguồn sửa kết quả)
  if (r.statusTo === 'finished' || r.statusTo === 'cancelled') await scoreFixture(f.id);

  await cache.invalidate('fixtures:');
  await cache.invalidate(`fixture:${f.id}:`);
  const summary = await summaryById(f.id);
  if (summary) gateway.broadcastFixture(summary);
}

function isScoringGoal(e: EventRow) {
  return e.type === 'GOAL' && e.detail !== 'MISSED_PENALTY';
}

/** "Thay đổi đáng kể": có bàn thắng/thẻ đỏ mới hoặc tổng cú sút tăng ≥ 4 kể từ bản phân tích gần nhất. */
async function significantSinceLastAnalysis(fixtureId: number): Promise<boolean> {
  const last = await queryOne<any>(
    `SELECT data_version, input FROM analyses WHERE fixture_id = $1 AND source = 'template' ORDER BY created_at DESC LIMIT 1`,
    [fixtureId],
  );
  const sinceVersion = last?.data_version ?? 0;
  const events = await query(
    `SELECT 1 FROM match_events WHERE fixture_id = $1 AND first_seen_version > $2 AND
       ((type = 'GOAL' AND detail <> 'MISSED_PENALTY') OR (type = 'CARD' AND detail IN ('RED','SECOND_YELLOW'))) LIMIT 1`,
    [fixtureId, sinceVersion],
  );
  if (events.length) return true;
  const shotsNow = await query<{ value: number | null }>(
    `SELECT value FROM team_match_stats WHERE fixture_id = $1 AND stat_key = 'total_shots'`,
    [fixtureId],
  );
  const total = shotsNow.reduce((s, r) => s + (r.value ?? 0), 0);
  const prev = (last?.input?.stats ?? []).find((s: any) => s.key === 'total_shots');
  const prevTotal = prev ? (prev.home ?? 0) + (prev.away ?? 0) : 0;
  return total - prevTotal >= 4;
}
