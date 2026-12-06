import './setup-env.js';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { replayNewsItems } from '../src/news/replayNews.js';
import { resetNewsState, setFeedFetcher, syncNews } from '../src/news/newsService.js';
import { parseFeed, truncate } from '../src/news/rss.js';
import { setProvider } from '../src/providers/index.js';
import { ReplayProvider, SCRIPTED_KICKOFF_OFFSET_MS } from '../src/providers/replay/replayProvider.js';
import { applyFixtureDetail } from '../src/sync/fixtureSync.js';
import { syncLive, syncSchedule } from '../src/sync/worker.js';
import { detail, FakeProvider, fixture, follow, goal, HOME, notificationsOf, resetDb, setupCompetition } from './helpers.js';

const RSS = (items: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Báo Thể thao</title>
${items}
</channel></rss>`;

const ITEM_1 = `<item><title><![CDATA[Đội Nhà chuẩn bị cho trận derby]]></title>
  <link>https://bao.example/doi-nha-derby.html</link><guid>https://bao.example/doi-nha-derby.html</guid>
  <pubDate>${new Date(Date.now() - 3600_000).toUTCString()}</pubDate>
  <description><![CDATA[<a href="https://bao.example/x"><img src="https://img.example/a.jpg" /></a></br>HLV &amp; cầu thủ <b>Đội Nhà</b> tập luyện &quot;kín&quot;.]]></description></item>`;
const ITEM_2 = `<item><title>Giải khác: kết quả vòng 3</title><link>https://bao.example/vong-3.html</link>
  <pubDate>${new Date(Date.now() - 7200_000).toUTCString()}</pubDate><description>Tổng hợp các trận đấu.</description></item>`;
const ITEM_NEW = `<item><title>Doi Nha có tân binh</title><link>https://bao.example/tan-binh.html</link>
  <pubDate>${new Date(Date.now() - 60_000).toUTCString()}</pubDate><description>Tin chuyển nhượng.</description>
  <media:thumbnail url="https://img.example/b.jpg" /></item>`;

describe('Ý tưởng Notion (tin tức, đánh giá trận) và P2 (tọa độ)', () => {
  let server: Server;
  let base = '';
  const tokens: Record<string, string> = {};

  const call = async (method: string, path: string, body?: unknown, who?: string) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const register = async (who: string) => {
    const r = await call('POST', '/api/auth/register', { email: `${who}@test.vn`, password: '123456', displayName: who });
    assert.equal(r.status, 201);
    tokens[who] = r.body.token;
    return r.body.user.id as number;
  };

  before(async () => {
    await resetDb();
    server = createServer(createApp());
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    setFeedFetcher(null);
    server.close();
    await pool.end();
  });

  // ================================================================== Notion mục 4–5: tin tức
  describe('Tin tức tổng hợp (Notion mục 4) và thông báo tin (mục 5)', () => {
    it('đọc RSS: bỏ HTML, giải mã ký tự, lấy ảnh, không chép quá đoạn tóm tắt', () => {
      const items = parseFeed(RSS(ITEM_1 + ITEM_2));
      assert.equal(items.length, 2);
      assert.equal(items[0].title, 'Đội Nhà chuẩn bị cho trận derby');
      assert.equal(items[0].summary, 'HLV & cầu thủ Đội Nhà tập luyện "kín".');
      assert.equal(items[0].imageUrl, 'https://img.example/a.jpg');
      assert.equal(items[0].url, 'https://bao.example/doi-nha-derby.html');
      const long = truncate('từ '.repeat(200));
      assert.ok([...long].length <= 281 && long.endsWith('…'));
      // Atom
      const atom = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:1</id><title>Tin Atom</title>
        <link rel="alternate" href="https://a.example/1"/><updated>2026-11-20T10:00:00Z</updated><summary>Tóm tắt</summary></entry></feed>`);
      assert.deepEqual([atom[0].guid, atom[0].url, atom[0].summary], ['tag:1', 'https://a.example/1', 'Tóm tắt']);
      assert.deepEqual(parseFeed('không phải xml <<<'), []);
    });

    it('lần đồng bộ đầu chỉ nạp tin; tin mới về đội theo dõi → thông báo cho người BẬT nhận tin, không trùng', async () => {
      const { competitionId, seasonId } = await setupCompetition();
      await applyFixtureDetail('replay', detail(fixture({ providerId: 'NEWS-F', statusCode: 'NS', elapsed: null, homeGoals: null, awayGoals: null, kickoffAt: new Date(Date.now() + 30 * 86400_000).toISOString() }), []), competitionId, seasonId);
      const homeId = (await queryOne<{ id: number }>(`SELECT id FROM teams WHERE provider_id = $1`, [HOME.providerId]))!.id;

      const fanOn = await register('tin-bat');
      const fanOff = await register('tin-tat');
      await follow(fanOn, 'team', homeId);
      await follow(fanOff, 'team', homeId);
      // Mặc định thông báo tin tức TẮT
      const prefs = await call('GET', '/api/me/notification-preferences', undefined, 'tin-bat');
      assert.equal(prefs.body.news, false);
      assert.equal(prefs.body.newsAvailable, true);
      assert.equal((await call('PUT', '/api/me/notification-preferences', { news: true }, 'tin-bat')).body.news, true);

      config.news.feeds = [{ name: 'Báo Thử', url: 'https://bao.example/rss' }];
      let xml = RSS(ITEM_1 + ITEM_2);
      setFeedFetcher(async () => xml);
      resetNewsState();
      await syncNews();
      assert.equal((await notificationsOf(fanOn)).filter((n) => n.type === 'news').length, 0, 'lần đầu không gửi dồn tin cũ');

      const list = await call('GET', `/api/news?teamId=${homeId}`);
      assert.equal(list.status, 200);
      assert.deepEqual(list.body.items.map((a: any) => a.title), ['Đội Nhà chuẩn bị cho trận derby']);
      assert.equal(list.body.items[0].teams[0].id, homeId);
      assert.equal(list.body.items[0].simulated, false);
      assert.ok(list.body.sources.includes('Báo Thử'));

      xml = RSS(ITEM_NEW + ITEM_1 + ITEM_2); // tên đội viết không dấu vẫn được nhận ra
      await syncNews();
      await syncNews(); // đồng bộ lại cùng nội dung không tạo thông báo trùng
      const got = (await notificationsOf(fanOn)).filter((n) => n.type === 'news');
      assert.equal(got.length, 1);
      assert.equal(got[0].title, 'Tin mới về Đội Nhà');
      assert.equal(got[0].body, 'Doi Nha có tân binh');
      assert.equal((await notificationsOf(fanOff)).filter((n) => n.type === 'news').length, 0, 'người không bật nhận tin không nhận');

      const mine = await call('GET', '/api/me/news', undefined, 'tin-bat');
      assert.equal(mine.body.items[0].title, 'Doi Nha có tân binh');
      assert.equal(mine.body.items[0].imageUrl, 'https://img.example/b.jpg');
      const one = await call('GET', `/api/news/${mine.body.items[0].id}`);
      assert.equal(one.body.url, 'https://bao.example/tan-binh.html');

      // Nguồn lỗi không làm hỏng các nguồn khác và không xóa tin đã có
      setFeedFetcher(async () => {
        throw new Error('HTTP 503');
      });
      await syncNews();
      assert.equal((await call('GET', '/api/news')).body.items.length, 3);
      config.news.feeds = [];
      setFeedFetcher(null);
    });

    it('bản tin mô phỏng chỉ dựng từ dữ liệu đã xác nhận: bàn bị VAR hủy không được ghi là bàn thắng', async () => {
      const { competitionId, seasonId } = await setupCompetition();
      const kickoff = new Date(Date.now() - 3 * 3600_000).toISOString();
      const f = fixture({ providerId: 'NEWS-R', kickoffAt: kickoff, statusCode: 'FT', elapsed: 90, homeGoals: 1, awayGoals: 0, ftHome: 1, ftAway: 0, htHome: 1, htAway: 0 });
      await applyFixtureDetail('replay', detail({ ...f, statusCode: '2H', homeGoals: 2 }, [goal({ minute: 12 }), goal({ minute: 60, playerName: 'Cầu Thủ C' })]), competitionId, seasonId);
      await applyFixtureDetail(
        'replay',
        detail(f, [goal({ minute: 12 }), { ...goal({ minute: 61 }), type: 'VAR', detail: 'VAR_GOAL_CANCELLED', detailRaw: 'Goal Disallowed' }]),
        competitionId,
        seasonId,
      );
      const recap = (await replayNewsItems()).find((n) => n.guid === 'recap:NEWS-R')!;
      assert.equal(recap.title, 'Đội Nhà 1-0 Đội Khách');
      assert.match(recap.summary!, /Cầu Thủ A \(12'\)/);
      assert.doesNotMatch(recap.summary!, /Cầu Thủ C/);
      assert.match(recap.summary!, /bị hủy sau khi VAR kiểm tra/);
      assert.equal(recap.url, null);
    });
  });

  // ================================================================== Notion mục 6: đánh giá trận
  describe('Đánh giá trận của người hâm mộ (Notion mục 6)', () => {
    let liveId = 0;
    let ftId = 0;

    before(async () => {
      const { competitionId, seasonId } = await setupCompetition();
      liveId = (await applyFixtureDetail('replay', detail(fixture({ providerId: 'REV-LIVE' }), []), competitionId, seasonId)).fixtureId;
      ftId = (
        await applyFixtureDetail(
          'replay',
          detail(fixture({ providerId: 'REV-FT', statusCode: 'FT', elapsed: 90, kickoffAt: new Date(Date.now() - 4 * 3600_000).toISOString(), ftHome: 0, ftAway: 0 }), []),
          competitionId,
          seasonId,
        )
      ).fixtureId;
      for (const who of ['r1', 'r2', 'r3', 'r4']) await register(who);
    });

    it('chỉ mở khi trận đã kết thúc; khách xem được nhưng phải đăng nhập để đánh giá', async () => {
      const live = await call('GET', `/api/fixtures/${liveId}/reviews`);
      assert.deepEqual([live.body.open, live.body.reason, live.body.summary.average], [false, 'in_progress', null]);
      assert.equal((await call('PUT', `/api/fixtures/${liveId}/review`, { rating: 5 }, 'r1')).status, 409);
      assert.equal((await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 5 })).status, 401);
      assert.equal((await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 6 }, 'r1')).status, 400);
      assert.equal((await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 4, comment: 'x'.repeat(281) }, 'r1')).status, 400);
    });

    it('mỗi người một đánh giá, được sửa; điểm trung bình và phân bố số sao', async () => {
      assert.equal((await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 2, comment: '  Trận   buồn ngủ  ' }, 'r1')).body.comment, 'Trận buồn ngủ');
      await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 5, comment: 'Đổi ý, hay!' }, 'r1');
      await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 4 }, 'r2');
      const r = await call('GET', `/api/fixtures/${ftId}/reviews`, undefined, 'r1');
      assert.equal(r.body.open, true);
      assert.deepEqual(r.body.summary, { count: 2, average: 4.5, distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 } });
      assert.equal(r.body.mine.rating, 5);
      assert.equal(r.body.items.length, 2);
    });

    it('3 người báo cáo → tự ẩn, không tính vào điểm; tác giả vẫn thấy, sửa không tự hiện lại', async () => {
      const r1Review = (await call('GET', `/api/fixtures/${ftId}/reviews`, undefined, 'r1')).body.mine;
      assert.equal((await call('POST', `/api/reviews/${r1Review.id}/report`, { reason: 'spam' }, 'r1')).status, 400);
      for (const who of ['r2', 'r3', 'r4']) assert.equal((await call('POST', `/api/reviews/${r1Review.id}/report`, { reason: 'offensive' }, who)).status, 204);
      const guest = await call('GET', `/api/fixtures/${ftId}/reviews`);
      assert.deepEqual([guest.body.summary.count, guest.body.summary.average], [1, 4]);
      assert.ok(!guest.body.items.some((i: any) => i.id === r1Review.id));
      const author = await call('GET', `/api/fixtures/${ftId}/reviews`, undefined, 'r1');
      assert.equal(author.body.mine.hidden, true);
      await call('PUT', `/api/fixtures/${ftId}/review`, { rating: 3, comment: 'sửa lại' }, 'r1');
      assert.equal((await call('GET', `/api/fixtures/${ftId}/reviews`, undefined, 'r1')).body.mine.hidden, true);
      const row = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM review_reports WHERE review_id = $1 AND status = 'open'`, [r1Review.id]);
      assert.equal(row!.n, 3);
      assert.equal((await call('DELETE', `/api/fixtures/${ftId}/review`, undefined, 'r2')).status, 204);
      assert.equal((await call('GET', `/api/fixtures/${ftId}/reviews`)).body.summary.average, null);
    });
  });

  // ================================================================== P2: FR19/FR20
  describe('P2 — sơ đồ cú sút, heatmap (FR19) và dữ liệu cho theo dõi trên sân (FR20)', () => {
    it('nguồn không có tọa độ → không vẽ bản đồ, báo rõ "không hỗ trợ"', async () => {
      const p = new FakeProvider();
      setProvider(p);
      const id = (await queryOne<{ id: number }>(`SELECT id FROM fixtures WHERE provider_id = 'REV-FT'`))!.id;
      const r = await call('GET', `/api/fixtures/${id}/pitch`);
      assert.deepEqual([r.body.providerSupports, r.body.available, r.body.shots.length, r.body.heatmaps.length], [false, false, 0, 0]);
      assert.match(r.body.note, /không cung cấp tọa độ/);
    });

    it('dữ liệu mẫu ở chế độ demo: bản đồ cú sút khớp thống kê, tỉ số và thống kê cầu thủ; có nhãn dữ liệu mẫu', async () => {
      await resetDb();
      const speed = 9;
      const anchor = Date.now();
      const provider = new ReplayProvider(speed);
      // Trận kịch bản đang diễn ra (phút 31): cú sút chỉ tới phút hiện tại
      let clock = anchor + SCRIPTED_KICKOFF_OFFSET_MS + 30 * (60000 / speed);
      provider.now = () => clock;
      provider.restart(anchor);
      setProvider(provider);
      await syncSchedule();
      await syncLive();
      const scripted = (await queryOne<{ id: number }>('SELECT id FROM fixtures WHERE provider_id = $1', [provider.scriptedLiveFixtureId]))!.id;
      const mid = await call('GET', `/api/fixtures/${scripted}/pitch`);
      assert.equal(mid.body.available, true);
      assert.ok(mid.body.shots.length > 0);
      assert.ok(mid.body.shots.every((x: any) => x.minute <= 31));
      assert.ok(mid.body.heatmaps.length >= 22);

      // Hết trận
      clock = anchor + SCRIPTED_KICKOFF_OFFSET_MS + 101 * (60000 / speed);
      await syncLive();
      await syncSchedule();

      const withCoords = await query<any>(`SELECT id, home_team_id, away_team_id, home_goals, away_goals, ft_home, ft_away, status_code FROM fixtures WHERE coords_source IS NOT NULL AND status_group = 'finished'`);
      assert.ok(withCoords.length >= 10, `cần nhiều trận có tọa độ, có ${withCoords.length}`);
      for (const f of withCoords) {
        const r = await call('GET', `/api/fixtures/${f.id}/pitch`);
        assert.equal(r.body.isSample, true);
        assert.match(r.body.sourceLabel, /Dữ liệu mẫu/);
        const stat = async (teamId: number, key: string) =>
          Number((await queryOne<{ value: number }>('SELECT value FROM team_match_stats WHERE fixture_id = $1 AND team_id = $2 AND stat_key = $3', [f.id, teamId, key]))!.value);
        for (const [side, teamId] of [['home', f.home_team_id], ['away', f.away_team_id]] as const) {
          const t = r.body.totals[side];
          assert.equal(t.shots, await stat(teamId, 'total_shots'), `trận ${f.id} ${side}: tổng cú sút`);
          assert.equal(t.onTarget, await stat(teamId, 'shots_on_target'), `trận ${f.id} ${side}: sút trúng đích`);
          const pl = await queryOne<{ s: number; o: number }>('SELECT sum(shots_total)::int AS s, sum(shots_on)::int AS o FROM player_match_stats WHERE fixture_id = $1 AND team_id = $2', [f.id, teamId]);
          assert.deepEqual([pl!.s, pl!.o], [t.shots, t.onTarget], `trận ${f.id} ${side}: cộng cú sút cầu thủ`);
          for (const s of r.body.shots) {
            assert.ok(s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100);
            assert.ok(s.minute >= 1 && s.minute <= 90);
          }
        }
        // Bàn thắng trên bản đồ = bàn của cầu thủ đội đó (phản lưới nhà không phải cú sút của đội hưởng lợi)
        const og = await query<{ team_id: number }>(`SELECT team_id FROM match_events WHERE fixture_id = $1 AND detail = 'OWN_GOAL' AND status = 'active'`, [f.id]);
        const ogFor = (teamId: number) => og.filter((o) => Number(o.team_id) !== Number(teamId)).length;
        assert.equal(r.body.totals.home.goals + ogFor(f.home_team_id), f.ft_home, `trận ${f.id}: bàn đội nhà`);
        assert.equal(r.body.totals.away.goals + ogFor(f.away_team_id), f.ft_away, `trận ${f.id}: bàn đội khách`);
        assert.ok(r.body.heatmaps.length >= 22, 'mỗi cầu thủ ra sân có heatmap');
        const h = r.body.heatmaps[0];
        assert.equal(h.cells.length, h.rows);
        assert.equal(h.cells[0].length, h.cols);
        assert.equal(h.cells.flat().reduce((a: number, b: number) => a + b, 0), h.touches);
      }

      // Trận kịch bản: bàn bị VAR hủy không còn là bàn trên bản đồ; tỉ số 2-1
      const s = await call('GET', `/api/fixtures/${scripted}/pitch`);
      assert.deepEqual([s.body.totals.home.goals, s.body.totals.away.goals], [2, 1]);
      assert.deepEqual([s.body.totals.home.shots, s.body.totals.home.onTarget, s.body.totals.away.shots, s.body.totals.away.onTarget], [15, 6, 7, 3]);
      assert.ok(s.body.shots.some((x: any) => x.situation === 'penalty' && x.outcome === 'goal' && x.minute === 81));

      // Mùa trước (nguồn không có thống kê) → không có tọa độ, không dựng bản đồ
      const old = (await queryOne<{ id: number }>(`SELECT id FROM fixtures WHERE provider_id LIKE 'R-F-2025-%' AND status_group = 'finished' LIMIT 1`))!.id;
      const o = await call('GET', `/api/fixtures/${old}/pitch`);
      assert.deepEqual([o.body.providerSupports, o.body.available, o.body.shots.length], [true, false, 0]);
      assert.ok(mid.body.shots.length < s.body.shots.length);
    });
  });
});
