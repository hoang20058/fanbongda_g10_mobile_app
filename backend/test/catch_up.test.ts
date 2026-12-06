import './setup-env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { BsdProvider } from '../src/providers/bsdProvider.js';
import { catchUpFixtures } from '../src/sync/catchUp.js';
import { upsertCompetition, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { AWAY, COMP, fixture, HOME, resetDb } from './helpers.js';

it('BSD bắt kịp trận đã kết thúc và đổi lịch theo ID, ghi mốc sau khi mọi giải thành công', async () => {
  await resetDb();
  const originalFetch = globalThis.fetch;
  const originalKey = config.bsd.key;
  config.bsd.key = 'bsd-test';
  try {
    const year = 2026, leagueId = 1, seasonId = 101;
    const now = Date.now();
    const at = (hours: number) => new Date(now + hours * 3600_000).toISOString();
    const from = new Date(at(-3));
    const competition = await upsertCompetition('pitchapi', { ...COMP, type: 'league', providerId: 'l_4WFCIZ' });
    const season = competition.seasonIds.get(year)!;
    const home = { ...HOME, providerId: 't_home', name: 'Arsenal' };
    const away = { ...AWAY, providerId: 't_away', name: 'Everton' };
    const pending = fixture({ home, away, providerId: 'm_existing', statusCode: '1H', kickoffAt: at(-4),
      bsdLink: { id: '41', homeId: '1', awayId: '2' } });
    const moved = fixture({ home: away, away: home, providerId: 'm_moved', statusCode: 'NS', kickoffAt: at(-1),
      bsdLink: { id: '42', homeId: '2', awayId: '1' } });
    const existing = await upsertFixtureBasic('pitchapi', pending, competition.competitionId, season);
    const existingMoved = await upsertFixtureBasic('pitchapi', moved, competition.competitionId, season);
    await query(`INSERT INTO sync_checkpoints VALUES ('bsd',$1)`, [from]);

    const played = { id: 41, league_id: leagueId, season_id: seasonId, event_date: at(-4), home_team_id: 1, away_team_id: 2,
      home_team: home.name, away_team: away.name, status: 'finished', home_score: 2, away_score: 1 };
    const rescheduled = { ...played, id: 43, event_date: at(24), home_team_id: 2, away_team_id: 1, home_team: away.name,
      away_team: home.name, status: 'notstarted', home_score: null, away_score: null };
    const discovered = { ...played, id: 44, event_date: at(-1), home_team_id: 3, home_team: 'Chelsea', status: 'inprogress',
      period: '1st_half', current_minute: 27, home_score: 0, away_score: 0 };
    let failSecondLeague = true;
    let firstPageRead: () => void = () => {};
    const firstPage = new Promise<void>((resolve) => { firstPageRead = resolve; });
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      const lid = Number(url.searchParams.get('league_id'));
      if (url.pathname.endsWith('/seasons/')) {
        const id = Number(url.pathname.split('/').at(-3));
        return Response.json({ league_id: id, seasons: [{ id: id === leagueId ? seasonId : id + 100, year, is_current: true }] });
      }
      if (url.pathname.endsWith('/events/')) {
        assert.ok(url.searchParams.get('date_from'));
        assert.ok(url.searchParams.get('date_to'));
        if (failSecondLeague && lid === 3) return new Response(null, { status: 429 });
        if (lid === leagueId) firstPageRead();
        const results = lid === leagueId ? [played, discovered] : [];
        return Response.json({ count: results.length, results });
      }
      if (url.pathname.endsWith('/changes/')) return Response.json({ until: new Date().toISOString(), truncated: false,
        changes: lid === leagueId ? [{ event_id: 42, changed_at: at(-2) }] : [] });
      if (url.pathname.endsWith('/events/42/')) return Response.json({ ...rescheduled, id: 42, event_date: at(-1), status: 'postponed', replaced_by: 43 });
      if (url.pathname.endsWith('/events/43/')) return Response.json(rescheduled);
      assert.fail(`Unexpected URL ${url.pathname}`);
    };

    const checkpoint = async () => (await queryOne<{ last_successful_sync_at: Date }>('SELECT last_successful_sync_at FROM sync_checkpoints'))!.last_successful_sync_at;
    const first = catchUpFixtures(new BsdProvider());
    const rejection = assert.rejects(first, /HTTP 429/);
    await Promise.race([firstPage, first]);
    assert.equal(await catchUpFixtures(new BsdProvider()), null);
    await rejection;
    assert.equal((await checkpoint()).getTime(), from.getTime());
    const finished = await queryOne('SELECT id, status_code, home_goals, away_goals, result_key FROM fixtures WHERE provider_id=$1', [pending.providerId]);
    assert.deepEqual(finished, { id: existing.fixtureId, status_code: 'FT', home_goals: 2, away_goals: 1, result_key: '2-1' });
    const movedLink = await queryOne('SELECT f.kickoff_at,l.fixture_id FROM fixture_provider_links l JOIN fixtures f ON f.id=l.fixture_id WHERE l.source_fixture_id=$1', ['43']);
    assert.deepEqual(movedLink, { fixture_id: existingMoved.fixtureId, kickoff_at: new Date(rescheduled.event_date) });
    assert.equal((await queryOne('SELECT status_code FROM fixtures WHERE provider_id=$1', ['bsd:44']))?.status_code, '1H');

    failSecondLeague = false;
    const result = await catchUpFixtures(new BsdProvider());
    assert.ok(result && result.changed === 0);
    assert.ok((await checkpoint()) > from);
    assert.equal((await checkpoint()).getTime(), result.through.getTime());
    assert.equal((await queryOne('SELECT count(*) AS n FROM fixtures'))?.n, 3);
  } finally {
    globalThis.fetch = originalFetch;
    config.bsd.key = originalKey;
    await pool.end();
  }
});
