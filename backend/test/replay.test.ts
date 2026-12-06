import './setup-env.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { getAnalyses } from '../src/analysis/analysisService.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { setProvider } from '../src/providers/index.js';
import { ReplayProvider, SCRIPTED_KICKOFF_OFFSET_MS } from '../src/providers/replay/replayProvider.js';
import { fixtureDetail } from '../src/services/fixtures.js';
import { drainPendingTasks } from '../src/sync/pipeline.js';
import { syncLive, syncSchedule, workerStats } from '../src/sync/worker.js';
import { createUser, follow, notificationsOf, resetDb } from './helpers.js';

/**
 * Phát lại trọn vẹn trận kịch bản của chế độ "Dữ liệu mô phỏng" với đồng hồ giả:
 * kiểm tra luồng đầu-cuối nguồn → chuẩn hóa → PostgreSQL → thông báo → tóm tắt.
 */
describe('Dữ liệu mô phỏng — trận kịch bản', () => {
  const speed = 9;
  const unit = 60000 / speed;
  const anchor = Date.now();
  let clock = anchor;
  const provider = new ReplayProvider(speed);
  provider.now = () => clock;
  provider.restart(anchor);
  let fixtureId = 0;
  let userId = 0;

  before(async () => {
    await resetDb();
    setProvider(provider);
    await syncSchedule();
    const f = await queryOne<{ id: number; home_team_id: number }>(`SELECT id, home_team_id FROM fixtures WHERE provider_id = $1`, [provider.scriptedLiveFixtureId]);
    fixtureId = f!.id;
    userId = await createUser('replay@test.vn');
    await follow(userId, 'team', f!.home_team_id);
  });

  after(async () => {
    await pool.end();
  });

  it('phát lại từ trước giờ bóng lăn tới khi kết thúc', async () => {
    for (let t = -2; t <= 101; t++) {
      clock = anchor + SCRIPTED_KICKOFF_OFFSET_MS + t * unit + unit / 2;
      await syncLive();
    }
    await drainPendingTasks();
    const d = (await fixtureDetail(fixtureId))!;
    assert.equal(d.fixture.status.code, 'FT');
    assert.deepEqual([d.fixture.score.home, d.fixture.score.away], [2, 1]);
    assert.deepEqual([d.fixture.score.htHome, d.fixture.score.htAway], [1, 1]);
  });

  it('bàn thắng phút 54 bị VAR hủy vẫn nằm trong timeline với trạng thái đã hủy', async () => {
    const d = (await fixtureDetail(fixtureId))!;
    const g54 = d.events.items.find((e) => e.type === 'GOAL' && e.minute === 54);
    assert.equal(g54?.status, 'cancelled');
    assert.ok(d.events.items.some((e) => e.type === 'VAR' && e.detail === 'VAR_GOAL_CANCELLED'));
  });

  it('bàn gỡ bị gửi trùng được gộp, phút được đính chính 31 → 32', async () => {
    const goals = await query<{ minute: number }>(`SELECT minute FROM match_events WHERE fixture_id = $1 AND type = 'GOAL' AND team_id = (SELECT away_team_id FROM fixtures WHERE id = $1)`, [fixtureId]);
    assert.deepEqual(goals.map((g) => g.minute), [32]);
    assert.ok(workerStats.duplicatesCollapsed > 0);
    assert.ok(workerStats.eventsCorrected > 0);
  });

  it('thông báo đúng và không trùng: 4 bàn, 1 đính chính, 1 thẻ đỏ, bắt đầu, kết thúc', async () => {
    const types = (await notificationsOf(userId)).map((n) => n.type);
    const count = (t: string) => types.filter((x) => x === t).length;
    assert.equal(count('kickoff'), 1);
    assert.equal(count('goal'), 4, 'bàn 12\', 31\', 54\' (sau đó bị hủy), 81\'');
    assert.equal(count('goal_cancelled'), 1);
    assert.equal(count('red_card'), 1);
    assert.equal(count('full_time'), 1);
  });

  it('có tóm tắt sau hiệp một và khi kết thúc, gắn với phiên bản dữ liệu', async () => {
    const a = await getAnalyses(fixtureId);
    const kinds = a.items.map((i) => i.kind);
    assert.ok(kinds.includes('halftime'));
    assert.ok(kinds.includes('fulltime'));
    const ft = a.items.find((i) => i.kind === 'fulltime')!;
    assert.match(ft.content, /thắng .* 2-1/);
    assert.ok(ft.dataVersion > 0);
  });

  it('trận đổi lịch được cập nhật giờ mới; trận mùa trước thiếu thống kê', async () => {
    const moved = await queryOne<{ kickoff_at: Date }>(`SELECT kickoff_at FROM fixtures WHERE provider_id = 'R-F-2026-8-4'`);
    assert.equal(moved!.kickoff_at.getTime(), anchor + 45 * 60_000);
    const old = await queryOne<{ id: number }>(`SELECT id FROM fixtures WHERE provider_id = 'R-F-2025-1-1'`);
    const d = (await fixtureDetail(old!.id))!;
    assert.equal(d.stats.available, false);
    assert.equal(d.lineups.available, false);
    assert.equal(d.events.available, true);
  });

  it('cúp không có bảng xếp hạng; giải có bảng xếp hạng 8 đội', async () => {
    const st = await query(`SELECT * FROM standings s JOIN seasons se ON se.id = s.season_id WHERE se.year = 2026`);
    assert.equal(st.length, 8);
    const cup = await queryOne<{ has_standings: boolean }>(`SELECT has_standings FROM competitions WHERE provider_id = 'R-CUP'`);
    assert.equal(cup!.has_standings, false);
  });
});
