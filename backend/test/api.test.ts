import './setup-env.js';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { pool, queryOne } from '../src/db/pool.js';
import { applyFixtureDetail } from '../src/sync/fixtureSync.js';
import { afterApply } from '../src/sync/pipeline.js';
import { gateway } from '../src/ws/gateway.js';
import { detail, fixture, goal, resetDb, setupCompetition } from './helpers.js';

describe('REST API và WebSocket', () => {
  let server: Server;
  let base = '';
  let token = '';

  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(auth && token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  before(async () => {
    await resetDb();
    server = createServer(createApp());
    gateway.attach(server);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    gateway.close();
    server.close();
    await pool.end();
  });

  it('FR01: đăng ký, đăng ký trùng, đăng nhập sai/đúng, mật khẩu được băm', async () => {
    const r = await call('POST', '/api/auth/register', { email: 'Fan@Test.vn', password: '123456', displayName: 'Fan' });
    assert.equal(r.status, 201);
    token = r.body.token;
    assert.equal(r.body.user.email, 'fan@test.vn');
    assert.equal((await call('POST', '/api/auth/register', { email: 'fan@test.vn', password: '123456', displayName: 'Fan' })).status, 409);
    const bad = await call('POST', '/api/auth/login', { email: 'fan@test.vn', password: 'sai' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.message, 'Email hoặc mật khẩu không đúng');
    assert.equal((await call('POST', '/api/auth/login', { email: 'fan@test.vn', password: '123456' })).status, 200);
    const row = await queryOne<{ password_hash: string }>(`SELECT password_hash FROM users WHERE email = 'fan@test.vn'`);
    assert.notEqual(row!.password_hash, '123456');
    assert.match(row!.password_hash, /^\$2[aby]\$/);
  });

  it('validation trả lỗi tiếng Việt', async () => {
    const r = await call('POST', '/api/auth/register', { email: 'x', password: '1', displayName: 'A' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.message, 'Email không hợp lệ');
    const s = await call('GET', '/api/search?q=a');
    assert.equal(s.body.error.message, 'Nhập ít nhất 2 ký tự');
  });

  it('FR02: thao tác ghi cần đăng nhập; theo dõi/bỏ theo dõi', async () => {
    const comp = await setupCompetition();
    assert.equal((await call('PUT', `/api/me/follows/competition/${comp.competitionId}`, undefined, false)).status, 401);
    assert.equal((await call('PUT', `/api/me/follows/competition/${comp.competitionId}`)).status, 204);
    assert.equal((await call('PUT', `/api/me/follows/competition/${comp.competitionId}`)).status, 204, 'lặp lại không lỗi');
    let f = await call('GET', '/api/me/follows');
    assert.equal(f.body.competitions.length, 1);
    assert.equal((await call('DELETE', `/api/me/follows/competition/${comp.competitionId}`)).status, 204);
    f = await call('GET', '/api/me/follows');
    assert.equal(f.body.competitions.length, 0);
  });

  it('FR03: đọc và cập nhật cấu hình thông báo', async () => {
    const g = await call('GET', '/api/me/notification-preferences');
    assert.equal(g.body.preMatchMinutes, 15, 'mặc định nhắc trước 15 phút');
    assert.ok(g.body.supportedTypes.includes('goal'));
    const p = await call('PUT', '/api/me/notification-preferences', { goal: false, preMatchMinutes: 30 });
    assert.equal(p.body.goal, false);
    assert.equal(p.body.preMatchMinutes, 30);
    assert.equal((await call('PUT', '/api/me/notification-preferences', { preMatchMinutes: 7 })).status, 400);
  });

  it('FR04 + FR05 + FR06: lịch theo ngày, tìm kiếm không dấu, chi tiết trận', async () => {
    const comp = await setupCompetition();
    const r = await applyFixtureDetail('replay', detail(fixture({ homeGoals: 1 }), [goal()]), comp.competitionId, comp.seasonId);
    const from = new Date(Date.now() - 86400_000).toISOString();
    const to = new Date(Date.now() + 86400_000).toISOString();
    const list = await call('GET', `/api/fixtures?from=${from}&to=${to}&status=live`);
    assert.equal(list.status, 200);
    assert.equal(list.body.groups[0].fixtures[0].id, r.fixtureId);
    const s = await call('GET', '/api/search?q=doi nha');
    assert.equal(s.body.teams[0].name, 'Đội Nhà');
    const d = await call('GET', `/api/fixtures/${r.fixtureId}`);
    assert.equal(d.body.fixture.round, 'Vòng 1');
    assert.equal(d.body.events.items[0].side, 'home');
    assert.equal((await call('GET', '/api/fixtures/999999')).status, 404);
  });

  it('WebSocket: nhận fixture_update cho trận đã đăng ký', async () => {
    const comp = await setupCompetition();
    const first = await applyFixtureDetail('replay', detail(fixture({ providerId: 'WS1' }), []), comp.competitionId, comp.seasonId);
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
    const messages: any[] = [];
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    ws.on('message', (m) => messages.push(JSON.parse(String(m))));
    ws.send(JSON.stringify({ type: 'subscribe', fixtureIds: [first.fixtureId] }));
    await new Promise((r) => setTimeout(r, 100));
    const r = await applyFixtureDetail('replay', detail(fixture({ providerId: 'WS1', homeGoals: 1 }), [goal()]), comp.competitionId, comp.seasonId);
    await afterApply(r);
    await new Promise((res) => setTimeout(res, 200));
    ws.close();
    const upd = messages.find((m) => m.type === 'fixture_update');
    assert.ok(upd, 'đã nhận cập nhật');
    assert.equal(upd.fixture.score.home, 1);
    assert.equal(upd.version, r.version);
  });
});
