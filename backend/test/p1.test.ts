import './setup-env.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { preMatchInsight } from '../src/analysis/insight.js';
import { answerQuestion } from '../src/analysis/qa.js';
import { addReaction, flushReactions, listMessages, postMessage, reactionTotals, reportMessage } from '../src/community/chat.js';
import { fanStats, lockState, scoreFixture, totalPoints, upsertPrediction } from '../src/community/predictions.js';
import { castVote, getVotes } from '../src/community/votes.js';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { setProvider } from '../src/providers/index.js';
import type { NFixtureDetail, NLineup, NPlayerMatchStat } from '../src/providers/types.js';
import { fixturePlayerStats } from '../src/services/players.js';
import { applyFixtureDetail, clearIdCaches, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { afterApply, drainPendingTasks } from '../src/sync/pipeline.js';
import { AWAY, createUser, detail, FakeProvider, fixture, follow, goal, HOME, notificationsOf, resetDb, setupCompetition } from './helpers.js';

/** Kiểm thử phạm vi P1 (mục 10: "khóa dự đoán bằng giờ server, chấm điểm một lần và tính lại khi sửa kết quả"). */

let comp: { competitionId: number; seasonId: number };

async function apply(d: NFixtureDetail) {
  const r = await applyFixtureDetail('replay', d, comp.competitionId, comp.seasonId, 'Nguồn kiểm thử');
  await afterApply(r);
  await drainPendingTasks();
  return r;
}

const scheduled = (providerId: string, minutesFromNow = 30) =>
  fixture({ providerId, statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: new Date(Date.now() + minutesFromNow * 60_000).toISOString() });

const finished = (providerId: string, home: number, away: number, extra: Partial<ReturnType<typeof fixture>> = {}) =>
  fixture({ providerId, statusCode: 'FT', elapsed: 90, homeGoals: home, awayGoals: away, ftHome: home, ftAway: away, kickoffAt: new Date(Date.now() - 100 * 60_000).toISOString(), ...extra });

const live = (providerId: string, home = 0, away = 0) => fixture({ providerId, statusCode: '2H', elapsed: 60, homeGoals: home, awayGoals: away });

before(async () => {
  await resetDb();
});
after(async () => {
  await pool.end();
});
beforeEach(async () => {
  await pool.query('TRUNCATE users, fixtures, teams, competitions, seasons, players RESTART IDENTITY CASCADE');
  clearIdCaches();
  comp = await setupCompetition();
});

describe('FR16 — khóa dự đoán bằng giờ server', () => {
  it('mở trước giờ bóng lăn, khóa khi đã đến giờ dù nguồn chưa báo bắt đầu', async () => {
    const u = await createUser('a@test.vn');
    const r = await apply(detail(scheduled('P1', 10), []));
    await upsertPrediction(r.fixtureId, u, 2, 1);
    await upsertPrediction(r.fixtureId, u, 3, 1); // được sửa trước khi khóa
    assert.equal((await queryOne('SELECT home_goals FROM predictions WHERE user_id=$1', [u])).home_goals, 3);
    await query(`UPDATE fixtures SET kickoff_at = now() - interval '1 second' WHERE id = $1`, [r.fixtureId]);
    await assert.rejects(upsertPrediction(r.fixtureId, u, 1, 1), (e: any) => e.status === 409 && e.code === 'prediction_locked');
    assert.equal((await lockState(r.fixtureId)).reason, 'kickoff');
  });

  it('khóa ngay khi nhận trạng thái bắt đầu, kể cả trước giờ dự kiến', async () => {
    const u = await createUser('b@test.vn');
    const r = await apply(detail(scheduled('P2', 20), []));
    await apply(detail({ ...scheduled('P2', 20), statusCode: '1H', elapsed: 1, homeGoals: 0, awayGoals: 0 }, []));
    await assert.rejects(upsertPrediction(r.fixtureId, u, 1, 0), (e: any) => e.status === 409);
    assert.equal((await lockState(r.fixtureId)).reason, 'started');
  });

  it('đổi lịch: chỉ mở lại khi trận chưa từng bắt đầu', async () => {
    const u = await createUser('c@test.vn');
    const r = await apply(detail(scheduled('P3', 5), []));
    await query(`UPDATE fixtures SET kickoff_at = now() - interval '1 minute' WHERE id = $1`, [r.fixtureId]);
    assert.equal((await lockState(r.fixtureId)).open, false);
    await upsertFixtureBasic('replay', scheduled('P3', 60), comp.competitionId, comp.seasonId); // nguồn báo lùi giờ
    assert.equal((await lockState(r.fixtureId)).open, true);
    await upsertPrediction(r.fixtureId, u, 1, 1);

    // Trận đã bắt đầu rồi nguồn lại báo "sắp diễn ra" (dữ liệu sai) → vẫn khóa
    const r2 = await apply(detail(scheduled('P4', 5), []));
    await apply(detail(live('P4'), []));
    await upsertFixtureBasic('replay', scheduled('P4', 90), comp.competitionId, comp.seasonId);
    assert.equal((await lockState(r2.fixtureId)).open, false);
  });
});

describe('BR05 — chấm điểm một lần, tính lại khi sửa kết quả', () => {
  it('3 điểm đúng tỉ số, 1 điểm đúng kết quả, 0 điểm còn lại; xử lý lại không cộng thêm', async () => {
    const [u1, u2, u3] = [await createUser('u1@t.vn'), await createUser('u2@t.vn'), await createUser('u3@t.vn')];
    const r = await apply(detail(scheduled('S1', 10), []));
    await upsertPrediction(r.fixtureId, u1, 2, 1);
    await upsertPrediction(r.fixtureId, u2, 1, 0);
    await upsertPrediction(r.fixtureId, u3, 0, 0);
    await apply(detail(live('S1', 1, 1), []));
    const fin = detail(finished('S1', 2, 1), [goal()]);
    await apply(fin);
    await apply(fin); // cùng bản cập nhật nhận lại
    await scoreFixture(r.fixtureId); // gọi chấm lại thủ công
    assert.deepEqual([await totalPoints(u1), await totalPoints(u2), await totalPoints(u3)], [3, 1, 0]);
    assert.equal((await query('SELECT * FROM point_ledger')).length, 3, 'mỗi dự đoán chỉ một dòng sổ điểm cho một phiên bản kết quả');

    // Nguồn sửa kết quả chính thức 2-1 → 2-2: chấm lại đúng một lần cho phiên bản mới
    await apply(detail(finished('S1', 2, 2, { referee: 'sửa kết quả' }), [goal(), goal({ minute: 88, teamProviderId: 'T-A', playerName: 'Khách' })]));
    await scoreFixture(r.fixtureId);
    assert.deepEqual([await totalPoints(u1), await totalPoints(u2), await totalPoints(u3)], [0, 0, 1]);
    assert.equal((await query('SELECT * FROM point_ledger')).length, 6);
    const f = await queryOne('SELECT result_version, result_key FROM fixtures WHERE id = $1', [r.fixtureId]);
    assert.equal(f.result_key, '2-2');
  });

  it('chấm theo tỉ số sau 90 phút + bù giờ, không tính hiệp phụ và luân lưu', async () => {
    const u = await createUser('et@t.vn');
    const r = await apply(detail(scheduled('S2', 10), []));
    await upsertPrediction(r.fixtureId, u, 1, 1);
    await apply(detail(live('S2', 1, 1), []));
    await apply(detail(finished('S2', 2, 1, { statusCode: 'AET', ftHome: 1, ftAway: 1 }), []));
    assert.equal(await totalPoints(u), 3);
  });

  it('trận hoãn chờ lịch mới, trận hủy không chấm điểm', async () => {
    const u = await createUser('pst@t.vn');
    const r = await apply(detail(scheduled('S3', 10), []));
    await upsertPrediction(r.fixtureId, u, 0, 0);
    await upsertFixtureBasic('replay', { ...scheduled('S3', 10), statusCode: 'PST' }, comp.competitionId, comp.seasonId);
    await scoreFixture(r.fixtureId);
    assert.equal(await totalPoints(u), 0);
    assert.equal((await queryOne('SELECT points FROM predictions WHERE user_id = $1', [u])).points, null, 'chưa chấm');
    await upsertFixtureBasic('replay', { ...scheduled('S3', 10), statusCode: 'CANC' }, comp.competitionId, comp.seasonId);
    await scoreFixture(r.fixtureId);
    assert.equal((await query('SELECT * FROM point_ledger')).length, 0);
  });

  it('đạt 20 điểm nhận huy hiệu "Fan tích cực"; điểm giảm khi sửa kết quả thì huy hiệu bị thu hồi', async () => {
    const u = await createUser('badge@t.vn');
    const ids: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await apply(detail(scheduled(`B${i}`, 10), []));
      await upsertPrediction(r.fixtureId, u, 1, 0);
      await apply(detail(live(`B${i}`), []));
      await apply(detail(finished(`B${i}`, 1, 0), []));
      ids.push(r.fixtureId);
    }
    let s = await fanStats(u);
    assert.equal(s.points, 21);
    assert.equal(s.badges[0].earned, true);
    // Sửa kết quả một trận 1-0 → 0-2: mất 3 điểm → 18 < 20
    await apply(detail(finished('B0', 0, 2, { referee: 'đính chính' }), []));
    s = await fanStats(u);
    assert.equal(s.points, 18);
    assert.equal(s.badges[0].earned, false);
    assert.match(s.note, /không quy đổi/);
  });
});

function lineups(): NLineup[] {
  return [
    { teamProviderId: HOME.providerId, formation: '4-3-3', coach: 'HLV A', startXI: [{ providerId: 'PH9', name: 'Cầu Thủ A', number: 9, position: 'F' }], substitutes: [{ providerId: 'PH19', name: 'Dự Bị A', number: 19, position: 'F' }] },
    { teamProviderId: AWAY.providerId, formation: '4-4-2', coach: 'HLV B', startXI: [{ providerId: 'PA9', name: 'Cầu Thủ B', number: 9, position: 'F' }], substitutes: [] },
  ];
}

describe('FR17 — bình chọn cầu thủ', () => {
  it('mở khi trận bắt đầu, mỗi người một phiếu được đổi, đóng 15 phút sau khi kết thúc', async () => {
    const u = await createUser('vote@t.vn');
    const r = await apply({ ...detail(scheduled('V1', 10), []), lineups: lineups() });
    assert.equal((await getVotes(r.fixtureId, u)).reason, 'not_started');
    await apply({ ...detail(live('V1'), []), lineups: lineups() });
    const v = await getVotes(r.fixtureId, u);
    assert.equal(v.open, true);
    assert.equal(v.candidates.length, 2, 'dự bị chưa vào sân thì không nằm trong danh sách');
    const home = v.candidates.find((c) => c.name === 'Cầu Thủ A')!;
    const away = v.candidates.find((c) => c.name === 'Cầu Thủ B')!;
    await castVote(r.fixtureId, u, home.teamId, home.playerKey);
    await castVote(r.fixtureId, u, away.teamId, away.playerKey); // đổi phiếu
    const after1 = await getVotes(r.fixtureId, u);
    assert.equal(after1.totalVotes, 1);
    assert.equal(after1.mine?.playerKey, away.playerKey);
    await assert.rejects(castVote(r.fixtureId, u, home.teamId, 'p:khong-co'), (e: any) => e.status === 400);

    await apply({ ...detail(finished('V1', 0, 0), []), lineups: lineups() });
    assert.equal((await getVotes(r.fixtureId, u)).open, true, 'vẫn mở trong 15 phút sau khi kết thúc');
    await query(`UPDATE fixtures SET finished_at = now() - interval '16 minutes' WHERE id = $1`, [r.fixtureId]);
    assert.equal((await getVotes(r.fixtureId, u)).reason, 'closed');
    await assert.rejects(castVote(r.fixtureId, u, home.teamId, home.playerKey), (e: any) => e.status === 409);
  });
});

describe('FR15 — phòng thảo luận và reaction', () => {
  it('lưu tin nhắn, giới hạn độ dài và tần suất, phân trang', async () => {
    const u = await createUser('chat@t.vn');
    const r = await apply(detail(live('C1'), []));
    const m = await postMessage(r.fixtureId, u, '  Trận   hay quá!  ');
    assert.equal(m.content, 'Trận hay quá!');
    await assert.rejects(postMessage(r.fixtureId, u, 'gửi tiếp ngay'), (e: any) => e.status === 429);
    await assert.rejects(postMessage(r.fixtureId, u, 'x'.repeat(301)), (e: any) => e.code === 'too_long');
    await assert.rejects(postMessage(r.fixtureId, u, '   '), (e: any) => e.code === 'empty');
    for (let i = 0; i < 4; i++) {
      await query(`UPDATE chat_messages SET created_at = created_at - interval '5 seconds' WHERE user_id = $1`, [u]);
      await postMessage(r.fixtureId, u, `tin ${i}`);
    }
    const page = await listMessages(r.fixtureId, null, 3);
    assert.equal(page.items.length, 3);
    assert.equal(page.hasMore, true);
    assert.equal(page.items[0].content, 'tin 3', 'mới nhất trước');
    const older = await listMessages(r.fixtureId, page.items[2].id, 3);
    assert.equal(older.items.length, 2);
  });

  it('báo cáo: không tự báo cáo, đủ 3 người báo cáo thì tin bị ẩn', async () => {
    const author = await createUser('tac-gia@t.vn');
    const r = await apply(detail(live('C2'), []));
    const m = await postMessage(r.fixtureId, author, 'nội dung xấu');
    await assert.rejects(reportMessage(m.id, author, 'spam', null), (e: any) => e.code === 'own_message');
    for (const e of ['r1@t.vn', 'r2@t.vn']) await reportMessage(m.id, await createUser(e), 'offensive', null);
    assert.equal((await listMessages(r.fixtureId, null, 10)).items[0].hidden, false);
    const r3 = await createUser('r3@t.vn');
    await reportMessage(m.id, r3, 'offensive', null);
    await reportMessage(m.id, r3, 'offensive', null); // báo cáo lặp không tính thêm
    const item = (await listMessages(r.fixtureId, null, 10)).items[0];
    assert.equal(item.hidden, true);
    assert.equal(item.content, null);
  });

  it('reaction được gộp theo khung thời gian rồi mới ghi', async () => {
    const u = await createUser('react@t.vn');
    const r = await apply(detail(live('C3'), []));
    addReaction(r.fixtureId, u, '⚽');
    addReaction(r.fixtureId, u, '⚽');
    addReaction(r.fixtureId, u, '🔥');
    assert.equal((await reactionTotals(r.fixtureId))['⚽'], 0, 'chưa ghi trước khi gộp');
    await flushReactions();
    const t = await reactionTotals(r.fixtureId);
    assert.equal(t['⚽'], 2);
    assert.equal(t['🔥'], 1);
    assert.throws(() => addReaction(r.fixtureId, u, '💩'), (e: any) => e.code === 'bad_emoji');
  });
});

describe('FR12 — hỏi đáp thống kê', () => {
  const stats = [
    { key: 'possession' as const, home: 62, away: 38 },
    { key: 'total_shots' as const, home: 14, away: 5 },
    { key: 'shots_on_target' as const, home: 6, away: 2 },
    { key: 'expected_goals' as const, home: 1.8, away: 0.6 },
  ];

  it('trả lời từ dữ liệu, nêu phiên bản; chưa bắt đầu → chưa đủ thông tin', async () => {
    const pre = await apply(detail(scheduled('Q0', 30), []));
    const a0 = await answerQuestion(pre.fixtureId, 'Đội nào tạo nhiều cơ hội hơn?', null);
    assert.equal(a0.insufficient, true);

    const r = await apply(detail(live('Q1', 1, 0), [goal()], stats));
    const a = await answerQuestion(r.fixtureId, 'Đội nào tạo nhiều cơ hội hơn?', null);
    assert.equal(a.source, 'rules');
    assert.match(a.answer, /Đội Nhà tạo ra nhiều cơ hội hơn/);
    assert.match(a.answer, /xG 1,8 so với 0,6/);
    assert.equal(a.dataVersion, r.version);
    const x = await answerQuestion(r.fixtureId, 'xG này có ý nghĩa gì?', null);
    assert.match(x.answer, /không phải xác suất thắng/);
    assert.match(x.answer, /Đội Nhà 1,8/);
    const p = await answerQuestion(r.fixtureId, 'Đội nào sẽ thắng?', null);
    assert.doesNotMatch(p.answer, /%/);
  });

  it('câu hỏi ngoài phạm vi khi không có AI → chưa đủ thông tin kèm gợi ý; AI bịa số → bị loại', async () => {
    const r = await apply(detail(live('Q2'), [], stats));
    const a = await answerQuestion(r.fixtureId, 'Thời tiết ở sân hôm nay ra sao', null);
    assert.equal(a.insufficient, true);
    assert.ok(a.suggestions.length > 0);

    const saved = { ...config.llm };
    config.llm.apiKey = 'test';
    try {
      const liar: typeof fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Đội Nhà có 37 cú sút trúng đích.' } }] }), { status: 200 });
      const b = await answerQuestion(r.fixtureId, 'Cầu thủ nào nguy hiểm nhất hôm nay ạ', null, liar);
      assert.ok(b.answer.length > 0);
      const c = await answerQuestion(r.fixtureId, 'Nhận xét giúp mình về hàng thủ', null, liar);
      assert.equal(c.insufficient, true, 'câu trả lời có số 9 không có trong dữ liệu → loại');
    } finally {
      Object.assign(config.llm, saved);
    }
  });
});

describe('FR13 — nhận định trước trận', () => {
  it('nguồn không có dự đoán → chỉ nhận định định tính, không có phần trăm', async () => {
    const fake = new FakeProvider();
    setProvider(fake);
    await apply(detail(finished('H1', 2, 0, { kickoffAt: new Date(Date.now() - 7 * 86400_000).toISOString() }), []));
    const r = await apply(detail(scheduled('H2', 60), []));
    const ins = await preMatchInsight(r.fixtureId);
    assert.equal(ins.prediction.available, false);
    assert.match(ins.insight.content, /không phải dự đoán kết quả/);
    assert.match(ins.insight.content, /Đối đầu/);
  });

  it('nguồn có endpoint dự đoán → hiển thị phần trăm của nguồn, lưu đệm để tiết kiệm hạn mức', async () => {
    const fake = new FakeProvider();
    fake.supportsPredictions = true;
    fake.prediction = { percentHome: 45, percentDraw: 30, percentAway: 25, advice: 'Double chance : draw or Đội Nhà', winnerName: 'Đội Nhà', winnerComment: null };
    setProvider(fake);
    const r = await apply(detail(scheduled('H3', 60), []));
    const a = await preMatchInsight(r.fixtureId);
    const b = await preMatchInsight(r.fixtureId);
    assert.equal(a.prediction.available, true);
    assert.deepEqual((a.prediction as any).percent, { home: 45, draw: 30, away: 25 });
    assert.equal((b.prediction as any).source, 'API-Football');
    assert.equal(fake.predictionCalls, 1);
  });
});

describe('FR09 — thống kê và điểm cầu thủ', () => {
  it('lưu điểm của nguồn kèm tên nguồn; cầu thủ không được chấm giữ "chưa có điểm"', async () => {
    const players: NPlayerMatchStat[] = [
      { teamProviderId: 'T-H', playerProviderId: 'PH9', name: 'Cầu Thủ A', number: 9, position: 'F', substitute: false, minutes: 90, rating: 7.8, goals: 1, assists: 0, shotsTotal: 4, shotsOn: 2, passesTotal: 20, passesKey: 1, tackles: 0, saves: null, yellow: 0, red: 0 },
      { teamProviderId: 'T-A', playerProviderId: 'PA9', name: 'Cầu Thủ B', number: 9, position: 'F', substitute: false, minutes: 90, rating: null, goals: 0, assists: 0, shotsTotal: 1, shotsOn: 0, passesTotal: 15, passesKey: 0, tackles: 1, saves: null, yellow: 1, red: 0 },
    ];
    const r = await apply({ ...detail(finished('PL1', 1, 0), [goal({ playerName: 'Cầu Thủ A' })]), lineups: lineups(), players });
    const s = await fixturePlayerStats(r.fixtureId);
    assert.equal(s.ratingsAvailable, true);
    assert.equal(s.home[0].rating, 7.8);
    assert.equal(s.home[0].ratingSource, 'Nguồn kiểm thử');
    assert.equal(s.away[0].rating, null);
    assert.equal(s.away[0].ratingSource, null);
  });
});

describe('Theo dõi cầu thủ — thông báo khi có thông tin mới (trang Notion)', () => {
  it('người theo dõi cầu thủ nhận thông báo khi cầu thủ ghi bàn; theo dõi cả đội lẫn cầu thủ vẫn chỉ một thông báo', async () => {
    const r = await apply(detail(live('N1'), []));
    const f = await queryOne('SELECT home_team_id FROM fixtures WHERE id = $1', [r.fixtureId]);
    const pl = await queryOne(
      `INSERT INTO players (provider, provider_id, team_id, name, search_name) VALUES ('replay', 'PX', $1, 'Cầu Thủ A', 'cau thu a') RETURNING id`,
      [f.home_team_id],
    );
    const fanOfPlayer = await createUser('fanp@t.vn');
    await follow(fanOfPlayer, 'player', pl.id);
    const fanOfBoth = await createUser('both@t.vn');
    await follow(fanOfBoth, 'player', pl.id);
    await follow(fanOfBoth, 'team', f.home_team_id);

    await apply(detail(live('N1', 1, 0), [goal({ playerName: 'Cầu Thủ A' })]));
    await apply(detail(live('N1', 2, 0), [goal({ playerName: 'Cầu Thủ A' }), goal({ minute: 70, playerName: 'Cầu Thủ C' })]));

    const a = (await notificationsOf(fanOfPlayer)).filter((n) => n.type === 'goal');
    const b = (await notificationsOf(fanOfBoth)).filter((n) => n.type === 'goal');
    assert.equal(a.length, 1, 'chỉ bàn của cầu thủ mình theo dõi');
    assert.match(a[0].body, /Cầu Thủ A/);
    assert.equal(b.length, 2, 'theo dõi cả đội → nhận cả 2 bàn, không trùng bàn của cầu thủ');
  });
});
