import './setup-env.js';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { ApiFootballProvider } from '../src/providers/apiFootball.js';
import { ProviderError, QuotaExceededError } from '../src/providers/types.js';

const savedApiFootball = { ...config.apiFootball };

function rawFixture(id: string) {
  return {
    fixture: { id: Number(id), timestamp: 1723896000, status: { short: 'FT', elapsed: 90 }, venue: {} },
    league: { id: 39, season: 2024 },
    teams: { home: { id: 1, name: 'Home' }, away: { id: 2, name: 'Away' } },
    goals: { home: 2, away: 1 },
    score: { halftime: { home: 1, away: 0 }, fulltime: { home: 2, away: 1 } },
    events: [],
    statistics: [],
    lineups: [],
    players: [],
  };
}

function success(ids: string[], headers?: HeadersInit) {
  return new Response(JSON.stringify({ errors: [], response: ids.map(rawFixture) }), { headers });
}

function failure(message: string, status = 200) {
  return new Response(JSON.stringify({ errors: { plan: message }, response: [] }), { status });
}

function mockApi(reply: (url: URL) => Response) {
  const requests: URL[] = [];
  mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    requests.push(url);
    return reply(url);
  });
  return requests;
}

describe('API-Football — chi tiết trận và giới hạn gói Free', () => {
  beforeEach(() => {
    config.apiFootball.key = 'test-only-key';
    config.apiFootball.baseUrl = 'https://football.test';
    mock.method(pool, 'query', async () => ({ rows: [] }));
  });

  afterEach(() => {
    Object.assign(config.apiFootball, savedApiFootball);
    mock.restoreAll();
    mock.timers.reset();
  });

  it('không gọi API khi không có trận cần tải', async () => {
    const requests = mockApi(() => success([]));
    assert.deepEqual(await new ApiFootballProvider().getFixtureDetails([]), []);
    assert.equal(requests.length, 0);
  });

  it('một trận dùng id, vẫn chuẩn hóa kết quả và diễn biến', async () => {
    const requests = mockApi((url) => success([url.searchParams.get('id')!]));
    const details = await new ApiFootballProvider().getFixtureDetails(['101']);
    assert.equal(requests[0].pathname, '/fixtures');
    assert.equal(requests[0].search, '?id=101');
    assert.equal(details[0].fixture.providerId, '101');
    assert.equal(details[0].fixture.ftHome, 2);
    assert.deepEqual(details[0].events, []);
  });

  it('gói hỗ trợ ids vẫn tải theo nhóm tối đa 20 trận', async () => {
    const requests = mockApi((url) =>
      success(url.searchParams.has('ids') ? url.searchParams.get('ids')!.split('-') : [url.searchParams.get('id')!]),
    );
    const ids = Array.from({ length: 41 }, (_, i) => String(i + 1));
    const details = await new ApiFootballProvider().getFixtureDetails(ids);
    assert.deepEqual(details.map((d) => d.fixture.providerId), ids);
    assert.equal(requests.length, 3);
    assert.equal(requests[0].searchParams.get('ids')!.split('-').length, 20);
    assert.equal(requests[1].searchParams.get('ids')!.split('-').length, 20);
    assert.equal(requests[2].search, '?id=41');
  });

  it('gói Free chuyển sang id và ghi nhớ cho các lần tải tiếp theo', async () => {
    const requests = mockApi((url) =>
      url.searchParams.has('ids')
        ? failure('Free plans do not have access to the Ids parameter.')
        : success([url.searchParams.get('id')!]),
    );
    const provider = new ApiFootballProvider();
    const first = await provider.getFixtureDetails(['101', '102']);
    const second = await provider.getFixtureDetails(['103', '104']);
    assert.deepEqual(first.map((d) => d.fixture.providerId), ['101', '102']);
    assert.deepEqual(second.map((d) => d.fixture.providerId), ['103', '104']);
    assert.deepEqual(requests.map((url) => url.search), ['?ids=101-102', '?id=101', '?id=102', '?id=103', '?id=104']);
  });

  it('lỗi quyền truy cập mùa giải không bị thử lại bằng id', async () => {
    const message = 'Free plans do not have access to this season, try from 2022 to 2024.';
    const requests = mockApi(() => failure(message));
    await assert.rejects(new ApiFootballProvider().getFixtureDetails(['101', '102']), (error: unknown) =>
      error instanceof ProviderError && error.message.includes(message),
    );
    assert.equal(requests.length, 1);
  });

  it('lỗi xác thực không bị thử lại bằng id', async () => {
    const requests = mockApi(() => failure('Invalid API key', 403));
    await assert.rejects(new ApiFootballProvider().getFixtureDetails(['101', '102']), ProviderError);
    assert.equal(requests.length, 1);
  });

  it('hết hạn mức không sinh thêm các request tải từng trận', async () => {
    const requests = mockApi(() => failure('Daily request limit reached', 429));
    await assert.rejects(new ApiFootballProvider().getFixtureDetails(['101', '102']), QuotaExceededError);
    assert.equal(requests.length, 1);
  });

  it('tôn trọng giới hạn theo phút từ header, tách biệt với hạn mức ngày', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
    const requests = mockApi((url) => success([url.searchParams.get('id')!], {
      'x-ratelimit-limit': '1',
      'x-ratelimit-requests-limit': '100',
      'x-ratelimit-requests-remaining': '99',
    }));
    const provider = new ApiFootballProvider();
    await provider.getFixtureDetails(['101']);
    assert.equal(provider.quotaRemaining, 99);
    const pending = provider.getFixtureDetails(['102']);
    await setImmediate();
    assert.equal(requests.length, 1);
    mock.timers.tick(59_999);
    await setImmediate();
    assert.equal(requests.length, 1);
    mock.timers.tick(1);
    assert.equal((await pending)[0].fixture.providerId, '102');
    assert.equal(requests.length, 2);
  });

  it('khi nhận ra gói Free, tính cả request trước đó vào mức 10 request/phút', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
    const requests = mockApi((url) =>
      url.searchParams.has('ids')
        ? failure('Free plans do not have access to the Ids parameter.')
        : success([url.searchParams.get('id')!]),
    );
    const provider = new ApiFootballProvider();
    for (let id = 1; id <= 9; id++) await provider.getFixtureDetails([String(id)]);
    const pending = provider.getFixtureDetails(['101', '102']);
    await setImmediate();
    assert.equal(requests.length, 10);
    mock.timers.tick(60_000);
    const details = await pending;
    assert.deepEqual(details.map((d) => d.fixture.providerId), ['101', '102']);
    assert.equal(requests.length, 12);
  });
});
