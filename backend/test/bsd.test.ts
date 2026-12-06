import './setup-env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { BsdProvider } from '../src/providers/bsdProvider.js';
import { setProvider } from '../src/providers/index.js';
import { standoutPlayers } from '../src/services/standoutPlayers.js';
import { applyFixtureDetail, upsertCompetition, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { applyDetails, syncSchedule } from '../src/sync/worker.js';
import { AWAY, COMP, detail, fixture, goal, HOME, resetDb } from './helpers.js';

it('ghép lịch BSD vào trận đã lưu, tải BXH và top mùa, giữ timeline khi PitchAPI dự phòng', async () => {
  const originalFetch = globalThis.fetch;
  const originalKeys = { bsd: config.bsd.key, pitch: config.pitchApi.key };
  const originalMode = config.dataMode;
  config.dataMode = 'bsd';
  config.bsd.key = 'bsd-test';
  config.pitchApi.key = 'pitch-test';
  try {
    await resetDb();
    const year = 2026, seasonId = 101, leagueId = 7, eventId = 42;
    const home = { ...HOME, providerId: 't_home', name: 'Arsenal' };
    const away = { ...AWAY, providerId: 't_away', name: 'Everton' };
    const original = fixture({ providerId: 'm_existing', competitionProviderId: 'l_0bfbkO', seasonYear: year, home, away });
    const competition = await upsertCompetition('pitchapi', { ...COMP, providerId: original.competitionProviderId });
    const season = competition.seasonIds.get(year)!;
    const stored = await upsertFixtureBasic('pitchapi', original, competition.competitionId, season);
    await applyFixtureDetail('pitchapi', { ...detail(original, [goal({ playerName: 'Player A', teamProviderId: home.providerId })]),
      source: 'pitchapi' }, competition.competitionId, season);

    let limit = false;
    let officialCounted = false;
    let groupedStandings = false;
    let tableCalls = 0;
    const match = { id: eventId, league_id: leagueId, season_id: seasonId, event_date: original.kickoffAt,
      status: 'inprogress', period: '1st_half', current_minute: 26, home_team_id: 1, away_team_id: 2,
      home_team: 'Arsenal', away_team: 'Everton', home_score: 1, away_score: 0 };
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const path = url.pathname;
      if (url.hostname === 'api.pitchapi.dev') {
        assert.equal(headers.get('X-Api-Key'), 'pitch-test');
        if (path.endsWith('/live')) return Response.json({ data: { match_id: 'm_existing', status: 'started',
          clock: { period: '2H', minute: 53 }, score_home: 2, score_away: 0,
          events: [{ type: 'goal', team_id: 't_home', minute: 51, player: { name: 'Pitch Player' } }] } });
        return new Response(null, { status: 404 });
      }
      assert.equal(url.hostname, 'sports.bzzoiro.com');
      assert.equal(headers.get('Authorization'), 'Token bsd-test');
      if (limit) return Response.json({ code: 'taster_exhausted' }, { status: 429, headers: { 'Retry-After': '60' } });
      if (path === '/api/v2/leagues/7/seasons/') return Response.json({ league_id: leagueId, seasons: [{ id: seasonId, year, is_current: true }] });
      if (path === '/api/v2/events/' && url.searchParams.get('season_id') === String(seasonId)) return Response.json({ count: 1, results: [match] });
      if (path.endsWith('/standings/')) {
        tableCalls++;
        const standings = [
          { team_id: 1, team_name: 'Arsenal', position: 1, played: officialCounted ? 2 : 1, won: officialCounted ? 2 : 1,
            drawn: 0, lost: 0, gf: officialCounted ? 3 : 2, ga: 0, pts: officialCounted ? 6 : 3, form: 'W', live: !officialCounted },
          { team_id: 2, team_name: 'Everton', position: 2, played: officialCounted ? 2 : 1, won: 0, drawn: 0,
            lost: officialCounted ? 2 : 1, gf: 0, ga: officialCounted ? 2 : 1, pts: 0, form: 'L', live: !officialCounted },
        ];
        return Response.json({ league_id: leagueId, season: { id: seasonId },
          ...(groupedStandings ? { groups: [{ group_name: 'League phase', standings }] } : { standings }) });
      }
      if (path.endsWith('/scorers/') || path.endsWith('/assists/')) return Response.json({ league_id: leagueId, season: { id: seasonId }, leaders: [
        { player_id: 10, player_name: 'Player A', team_id: 1, team_name: 'Arsenal', position: 'F', rank: 1, value: 2, matches: 1 },
      ] });
      if (path === '/api/v2/events/live/') return Response.json({ events: [match] });
      if (path.endsWith('/incidents/')) return Response.json({ event_id: eventId, incidents: [
        { type: 'goal', is_home: true, minute: 12, player: 'Player A', player_id: 10 },
      ] });
      if (path.endsWith('/lineups/')) return Response.json({ event_id: eventId, lineup_status: 'confirmed', lineups: {
        home: { team_id: 1, formation: '', players: [{ id: 10, name: 'Player A', jersey_number: 9, position: 'F' }], substitutes: [] },
        away: { team_id: 2, formation: '', players: [], substitutes: [] },
      }, unavailable_players: { home: [], away: [] } });
      if (path.endsWith('/player-stats/')) return Response.json({ event_id: eventId, player_stats: [
        { player_id: 10, team_id: 1, minutes_played: 26, rating: 7.6, goals: 1 },
      ] });
      return new Response(null, { status: 404 });
    };

    const provider = new BsdProvider();
    setProvider(provider);
    await syncSchedule();
    const link = await queryOne<{ fixture_id: number }>('SELECT fixture_id FROM fixture_provider_links WHERE source=$1 AND source_fixture_id=$2', ['bsd', String(eventId)]);
    assert.equal(link?.fixture_id, stored.fixtureId);
    assert.equal((await queryOne<{ n: number }>('SELECT count(*) AS n FROM fixtures'))?.n, 1);
    assert.equal((await queryOne<{ points: number }>('SELECT points FROM standings WHERE season_id=$1', [season]))?.points, 3);
    assert.deepEqual((await standoutPlayers({ seasonId: season })).map((p) => p.category), ['goals-1', 'assists-1']);

    const [primary] = await provider.getFixtureDetails([original.providerId]);
    assert.equal(primary.source, 'bsd');
    assert.equal(primary.players?.[0]?.rating, 7.6);
    await applyDetails([primary]);

    const server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const base = `http://127.0.0.1:${address.port}/api`;
      const load = async (path: string) => {
        const response = await originalFetch(base + path);
        assert.equal(response.status, 200);
        return response.json();
      };
      await query("UPDATE fixtures SET round='League phase · Matchday 1' WHERE id=$1", [stored.fixtureId]);
      await query('DELETE FROM standings WHERE season_id=$1', [season]);
      await query('DELETE FROM bsd_season_leaders WHERE season_id=$1', [season]);
      groupedStandings = true;
      // Khởi động lại adapter để kiểm tra không cần nạp lịch vào bộ nhớ trước khi mở tab.
      setProvider(new BsdProvider());
      const fixturePath = `/fixtures/${stored.fixtureId}/standings`;
      const calls = tableCalls;
      const [table, concurrent] = await Promise.all([load(fixturePath), load(fixturePath)]);
      assert.equal(tableCalls, calls + 1);
      assert.equal(table.available, true);
      assert.equal(table.liveUpdates, true);
      assert.equal(table.provisional, true);
      assert.equal(table.groups[0].name, 'League phase');
      assert.equal(table.groups[0].rows[0].points, 6);
      assert.deepEqual(concurrent.groups, table.groups);
      assert.equal((await queryOne<{ points: number }>('SELECT max(points) AS points FROM standings WHERE season_id=$1', [season]))?.points, 3);
      const team = await load(`/teams/${table.groups[0].rows[0].team.id}`);
      assert.equal(team.seasonStats[0].points, 6);
      assert.equal(team.seasonStats[0].provisional, true);
      assert.equal((await load(`/competitions/${competition.competitionId}/standout?seasonId=${season}`)).items.length, 2);

      await query("UPDATE fixtures SET round='Round of 16' WHERE id=$1", [stored.fixtureId]);
      const knockout = await load(fixturePath);
      assert.equal(knockout.provisional, false);
      assert.equal(knockout.groups[0].rows[0].points, 3);
      await query("UPDATE fixtures SET round='League phase · Matchday 1', status_group='finished',status_code='FT',finished_at=now() WHERE id=$1", [stored.fixtureId]);
      assert.equal((await load(fixturePath)).groups[0].rows[0].points, 6);
      officialCounted = true;
      await query('UPDATE standings SET source_live=FALSE, points=6 WHERE season_id=$1 AND rank=1', [season]);
      await query('UPDATE standings SET source_live=FALSE WHERE season_id=$1 AND rank=2', [season]);
      const finished = await load(fixturePath);
      assert.equal(finished.groups[0].rows[0].points, 6);
      assert.equal(finished.provisional, false);
      await query("UPDATE fixtures SET status_group='live',status_code='1H',finished_at=NULL WHERE id=$1", [stored.fixtureId]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    limit = true;
    const [backup] = await provider.getFixtureDetails([original.providerId]);
    assert.equal(backup.source, 'pitchapi');
    assert.equal(backup.fixture.homeGoals, 2);
    assert.equal(backup.events, null);
    await applyDetails([backup]);
    assert.equal((await queryOne<{ n: number }>('SELECT count(*) AS n FROM match_events WHERE fixture_id=$1 AND status=$2', [stored.fixtureId, 'active']))?.n, 1);
  } finally {
    globalThis.fetch = originalFetch;
    config.bsd.key = originalKeys.bsd;
    config.pitchApi.key = originalKeys.pitch;
    config.dataMode = originalMode;
    await pool.end();
  }
});
