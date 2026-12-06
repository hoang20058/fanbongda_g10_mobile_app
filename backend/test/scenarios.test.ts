import './setup-env.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { generateAnalysis, getAnalyses } from '../src/analysis/analysisService.js';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { processOutbox } from '../src/notifications/outbox.js';
import { scheduleReminders } from '../src/notifications/reminders.js';
import { setProvider } from '../src/providers/index.js';
import { QuotaExceededError } from '../src/providers/types.js';
import { fixtureDetail } from '../src/services/fixtures.js';
import { applyFixtureDetail, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { providerHealth } from '../src/sync/health.js';
import { afterApply, drainPendingTasks } from '../src/sync/pipeline.js';
import { syncLive } from '../src/sync/worker.js';
import { createUser, detail, FakeProvider, fixture, follow, goal, notificationsOf, resetDb, setupCompetition } from './helpers.js';

/**
 * Các kịch bản kiểm thử bắt buộc ở mục 10 của đặc tả.
 * Chạy với PostgreSQL thật (cơ sở dữ liệu fanthethao_test).
 */

let comp: { competitionId: number; seasonId: number };
let userId: number;
let fixtureId: number;
let homeTeamId: number;

async function apply(d: ReturnType<typeof detail>) {
  const r = await applyFixtureDetail('replay', d, comp.competitionId, comp.seasonId);
  await afterApply(r);
  await drainPendingTasks();
  return r;
}

before(async () => {
  await resetDb();
});

after(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('TRUNCATE users, fixtures, teams, competitions, seasons RESTART IDENTITY CASCADE');
  const { clearIdCaches } = await import('../src/sync/fixtureSync.js');
  clearIdCaches();
  providerHealth.reset();
  comp = await setupCompetition();
  userId = await createUser('fan@test.vn');
  // Lần nhập chi tiết đầu tiên: trận vừa bắt đầu, chưa có sự kiện
  const r = await apply(detail(fixture(), []));
  fixtureId = r.fixtureId;
  homeTeamId = (await queryOne<{ home_team_id: number }>('SELECT home_team_id FROM fixtures WHERE id=$1', [fixtureId]))!.home_team_id;
  await follow(userId, 'team', homeTeamId);
});

describe('BR04 — chống trùng', () => {
  it('cùng một bản cập nhật được worker nhận nhiều lần không tạo thêm thông báo', async () => {
    const d = detail(fixture({ homeGoals: 1, elapsed: 13 }), [goal()]);
    const r1 = await apply(d);
    const r2 = await apply(d);
    const r3 = await apply(d);
    assert.equal(r1.changed, true);
    assert.equal(r1.newEvents.length, 1);
    assert.equal(r2.changed, false, 'snapshot không đổi → bỏ qua');
    assert.equal(r3.changed, false);
    const goals = (await notificationsOf(userId)).filter((n) => n.type === 'goal');
    assert.equal(goals.length, 1);
    const events = await query('SELECT * FROM match_events WHERE fixture_id = $1', [fixtureId]);
    assert.equal(events.length, 1);
  });

  it('nguồn trả về cùng một sự kiện hai lần trong một snapshot → chỉ lưu một', async () => {
    const r = await apply(detail(fixture({ homeGoals: 1 }), [goal(), goal()]));
    assert.equal(r.duplicatesCollapsed, 1);
    assert.equal(r.newEvents.length, 1);
    assert.equal((await notificationsOf(userId)).filter((n) => n.type === 'goal').length, 1);
  });

  it('nguồn sửa phút bàn thắng → cập nhật sự kiện cũ, không báo bàn thắng mới', async () => {
    await apply(detail(fixture({ homeGoals: 1, elapsed: 31 }), [goal({ minute: 31 })]));
    const r = await apply(detail(fixture({ homeGoals: 1, elapsed: 33 }), [goal({ minute: 32 })]));
    assert.equal(r.newEvents.length, 0);
    assert.equal(r.correctedEvents.length, 1);
    assert.equal(r.correctedEvents[0].minute, 32);
    assert.equal((await notificationsOf(userId)).filter((n) => n.type === 'goal').length, 1);
  });

  it('theo dõi cả đội và giải (chồng lặp) vẫn chỉ nhận một thông báo cho mỗi sự kiện (BR07)', async () => {
    await follow(userId, 'competition', comp.competitionId);
    await apply(detail(fixture({ homeGoals: 1 }), [goal()]));
    assert.equal((await notificationsOf(userId)).filter((n) => n.type === 'goal').length, 1);
  });
});

describe('BR03 — bàn thắng bị hủy sau VAR', () => {
  it('đánh dấu hủy, giữ trong timeline, giảm tỉ số và gửi thông báo đính chính', async () => {
    await apply(detail(fixture({ homeGoals: 1, elapsed: 54 }), [goal({ minute: 54 })]));
    const r = await apply(
      detail(fixture({ homeGoals: 0, elapsed: 57 }), [
        { ...goal({ minute: 56 }), type: 'VAR', detail: 'VAR_GOAL_CANCELLED', detailRaw: 'Goal Disallowed - offside' },
      ]),
    );
    assert.equal(r.cancelledEvents.length, 1);
    const d = await fixtureDetail(fixtureId);
    assert.equal(d!.fixture.score.home, 0);
    const cancelled = d!.events.items.find((e) => e.type === 'GOAL');
    assert.equal(cancelled?.status, 'cancelled', 'bàn bị hủy vẫn hiển thị với trạng thái đã hủy');
    const types = (await notificationsOf(userId)).map((n) => n.type);
    assert.deepEqual(types, ['goal', 'goal_cancelled']);
  });

  it('không coi mọi thay đổi tỉ số là bàn thắng mới: tỉ số tăng nhưng chưa có sự kiện → chưa báo', async () => {
    await apply(detail(fixture({ homeGoals: 1, elapsed: 40 }), []));
    assert.equal((await notificationsOf(userId)).filter((n) => n.type === 'goal').length, 0);
  });
});

describe('Lần nhập đầu và chuyển trạng thái', () => {
  it('nhập chi tiết lần đầu cho trận đã có bàn thắng (khởi động lại giữa trận) không báo sự kiện cũ', async () => {
    const r = await apply(detail(fixture({ providerId: 'F-mid', homeGoals: 2, elapsed: 70 }), [goal({ minute: 10 }), goal({ minute: 50 })]));
    assert.equal(r.firstDetail, true);
    assert.equal((await notificationsOf(userId)).length, 0);
  });

  it('kết thúc trận → thông báo kết thúc + tóm tắt kết thúc trận', async () => {
    await apply(detail(fixture({ homeGoals: 1 }), [goal()]));
    await apply(detail(fixture({ statusCode: 'FT', elapsed: 90, homeGoals: 1, ftHome: 1, ftAway: 0 }), [goal()]));
    const types = (await notificationsOf(userId)).map((n) => n.type);
    assert.ok(types.includes('full_time'));
    const a = await getAnalyses(fixtureId);
    assert.equal(a.items[0].kind, 'fulltime');
    assert.equal(a.items[0].source, 'template');
    assert.match(a.items[0].content, /Kết thúc trận, Đội Nhà thắng Đội Khách 1-0/);
  });

  it('người dùng tắt toàn bộ thông báo hoặc tắt loại "bàn thắng" thì không nhận (FR03, BR07)', async () => {
    await query(`INSERT INTO notification_preferences (user_id, goal) VALUES ($1, FALSE)`, [userId]);
    await apply(detail(fixture({ homeGoals: 1 }), [goal()]));
    assert.equal((await notificationsOf(userId)).length, 0);
    await query(`UPDATE notification_preferences SET goal = TRUE, enabled = FALSE WHERE user_id = $1`, [userId]);
    await apply(detail(fixture({ homeGoals: 2 }), [goal(), goal({ minute: 30, playerName: 'Cầu Thủ B' })]));
    assert.equal((await notificationsOf(userId)).length, 0);
  });
});

describe('FR03 — nhắc trước trận khi đổi lịch, hoãn, hủy', () => {
  it('đổi giờ thi đấu → nhắc theo giờ cũ bị hủy, nhắc lại theo giờ mới', async () => {
    const kickoff = new Date(Date.now() + 10 * 60_000);
    const basic = await upsertFixtureBasic('replay', fixture({ providerId: 'F2', statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: kickoff.toISOString() }), comp.competitionId, comp.seasonId);
    assert.equal(await scheduleReminders(), 1);
    assert.equal(await scheduleReminders(), 0, 'chạy lại không tạo nhắc trùng');

    // Nguồn báo lùi giờ 30 phút trước khi kịp gửi
    const later = new Date(kickoff.getTime() + 30 * 60_000);
    const moved = await upsertFixtureBasic('replay', fixture({ providerId: 'F2', statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: later.toISOString() }), comp.competitionId, comp.seasonId);
    assert.equal(moved.kickoffChanged, true);
    await processOutbox();
    const first = (await notificationsOf(userId)).filter((n) => n.type === 'pre_match');
    assert.equal(first[0].status, 'cancelled');

    // 10 phút trước giờ mới → tạo nhắc mới và gửi được
    assert.equal(await scheduleReminders(new Date(later.getTime() - 10 * 60_000)), 1);
    await processOutbox();
    const all = (await notificationsOf(userId)).filter((n) => n.type === 'pre_match');
    assert.deepEqual(all.map((n) => n.status), ['cancelled', 'sent']);
    assert.ok(basic.fixtureId > 0);
  });

  it('trận bị hoãn sau khi đã lập nhắc → nhắc bị hủy', async () => {
    const kickoff = new Date(Date.now() + 10 * 60_000).toISOString();
    const base = fixture({ providerId: 'F3', statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: kickoff });
    await upsertFixtureBasic('replay', base, comp.competitionId, comp.seasonId);
    await scheduleReminders();
    await upsertFixtureBasic('replay', { ...base, statusCode: 'PST' }, comp.competitionId, comp.seasonId);
    await processOutbox();
    const pre = (await notificationsOf(userId)).filter((n) => n.type === 'pre_match');
    assert.equal(pre[0].status, 'cancelled');
  });

  it('người dùng chọn nhắc trước 60 phút được nhắc sớm hơn người mặc định 15 phút', async () => {
    const other = await createUser('som@test.vn');
    await follow(other, 'team', homeTeamId);
    await query(`INSERT INTO notification_preferences (user_id, pre_match_minutes) VALUES ($1, 60)`, [other]);
    const kickoff = new Date(Date.now() + 40 * 60_000).toISOString();
    await upsertFixtureBasic('replay', fixture({ providerId: 'F4', statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: kickoff }), comp.competitionId, comp.seasonId);
    await scheduleReminders();
    assert.equal((await notificationsOf(other)).length, 1);
    assert.equal((await notificationsOf(userId)).length, 0);
  });
});

describe('BR02 — dữ liệu thiếu', () => {
  it('thống kê null hiển thị "chưa có dữ liệu", không thay bằng 0; xG chỉ có khi nguồn cung cấp', async () => {
    await apply(
      detail(fixture({ elapsed: 30 }), [], [
        { key: 'possession', home: 55, away: 45 },
        { key: 'corners', home: null, away: null },
      ]),
    );
    const d = await fixtureDetail(fixtureId);
    const corners = d!.stats.items.find((s) => s.key === 'corners');
    assert.equal(corners?.home, null);
    const fouls = d!.stats.items.find((s) => s.key === 'fouls');
    assert.equal(fouls?.home, null, 'chỉ số cơ bản không có trong nguồn vẫn có hàng với giá trị null');
    assert.equal(d!.stats.items.find((s) => s.key === 'expected_goals'), undefined);
    const yellow = d!.stats.items.find((s) => s.key === 'yellow_cards');
    assert.equal(yellow?.home, null, 'không có số liệu thẻ thì không tự suy ra là 0');
  });
});

describe('NFR05 — API hết hạn mức', () => {
  it('worker ngừng gọi nguồn, API vẫn phục vụ dữ liệu đã lưu và gắn cờ dữ liệu cũ', async () => {
    const fake = new FakeProvider();
    fake.error = new QuotaExceededError('You have reached the request limit for the day');
    setProvider(fake);
    await syncLive();
    assert.equal(providerHealth.isQuotaExhausted(), true);
    const d = await fixtureDetail(fixtureId);
    assert.ok(d, 'vẫn đọc được trận từ PostgreSQL');
    assert.equal(d!.stale, true);
    assert.equal(d!.staleReason, 'quota');
  });
});

describe('FR11 — AI quá hạn chờ', () => {
  it('AI timeout → vẫn có bản tóm tắt theo mẫu, ghi rõ lý do dự phòng', async () => {
    await apply(detail(fixture({ statusCode: 'HT', elapsed: 45, homeGoals: 1, htHome: 1, htAway: 0 }), [goal()]));
    const saved = { ...config.llm };
    config.llm.apiKey = 'test-key';
    config.llm.timeoutMs = 50;
    try {
      const hanging: typeof fetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      await generateAnalysis(fixtureId, 'halftime', 0, { fetchImpl: hanging });
      const a = await getAnalyses(fixtureId);
      const ht = a.items.find((i) => i.kind === 'halftime')!;
      assert.equal(ht.source, 'template');
      assert.equal(ht.aiFallbackReason, 'timeout');
      assert.match(ht.content, /Hết hiệp một, Đội Nhà tạm dẫn Đội Khách 1-0/);
    } finally {
      Object.assign(config.llm, saved);
    }
  });

  it('AI bịa số liệu không có trong dữ liệu → bị loại, dùng bản mẫu', async () => {
    await apply(detail(fixture({ statusCode: 'HT', elapsed: 45, homeGoals: 1, htHome: 1, htAway: 0 }), [goal()]));
    const saved = { ...config.llm };
    config.llm.apiKey = 'test-key';
    try {
      const liar: typeof fetch = async () =>
        new Response(JSON.stringify({ model: 'fake', choices: [{ message: { content: 'Đội Nhà có 73% cơ hội thắng trận.' } }] }), { status: 200 });
      await generateAnalysis(fixtureId, 'halftime', 0, { fetchImpl: liar });
      const ht = (await getAnalyses(fixtureId)).items.find((i) => i.kind === 'halftime')!;
      assert.equal(ht.source, 'template');
      assert.equal(ht.aiFallbackReason, 'error');
    } finally {
      Object.assign(config.llm, saved);
    }
  });
});

describe('NFR03 — kết nối lại sau khi bỏ lỡ nhiều cập nhật', () => {
  it('snapshot REST luôn phản ánh phiên bản mới nhất, đủ sự kiện đã lưu', async () => {
    const v0 = (await fixtureDetail(fixtureId))!.dataVersion;
    await apply(detail(fixture({ homeGoals: 1, elapsed: 12 }), [goal()]));
    await apply(detail(fixture({ homeGoals: 1, awayGoals: 1, elapsed: 30 }), [goal(), goal({ minute: 30, teamProviderId: 'T-A', playerName: 'Khách 9' })]));
    await apply(detail(fixture({ homeGoals: 2, awayGoals: 1, elapsed: 70 }), [goal(), goal({ minute: 30, teamProviderId: 'T-A', playerName: 'Khách 9' }), goal({ minute: 70, playerName: 'Cầu Thủ C' })]));
    const d = await fixtureDetail(fixtureId);
    assert.equal(d!.fixture.score.home, 2);
    assert.equal(d!.fixture.score.away, 1);
    assert.equal(d!.events.items.length, 3);
    assert.equal(d!.dataVersion, v0 + 3, 'mỗi bản cập nhật khác nhau tăng đúng một phiên bản');
  });
});
