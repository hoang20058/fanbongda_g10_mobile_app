import './setup-env.js';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { BsdProvider } from '../src/providers/bsdProvider.js';
import { setProvider } from '../src/providers/index.js';
import { upsertCompetition, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { COMP, fixture, HOME, AWAY, resetDb } from './helpers.js';

it('đối đầu BSD ghép trận cũ đúng ID và hồ sơ cầu thủ dùng các tài nguyên BSD', async () => {
  await resetDb();
  const before = { mode: config.dataMode, bsd: config.bsd.key, pitch: config.pitchApi.key, fetch: globalThis.fetch };
  config.dataMode = 'bsd';
  config.bsd.key = 'bsd-test';
  config.pitchApi.key = 'pitch-test';
  setProvider(new BsdProvider());
  const server = createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const competition = await upsertCompetition('pitchapi', { ...COMP, providerId: 'l_4WFCIZ' });
    const season = competition.seasonIds.get(2026)!;
    const home = { ...HOME, providerId: 't_home' }, away = { ...AWAY, providerId: 't_away' };
    const match = await upsertFixtureBasic('pitchapi', fixture({ providerId: 'm_fixture', home, away, statusCode: 'NS',
      kickoffAt: '2026-09-05T14:00:00Z', bsdLink: { id: '400', homeId: '1', awayId: '2' } }), competition.competitionId, season);
    const previous = await upsertFixtureBasic('pitchapi', fixture({ providerId: 'm_old', home: away, away: home, statusCode: 'FT',
      kickoffAt: '2026-06-01T14:00:00Z', homeGoals: 0, awayGoals: 1,
      bsdLink: { id: '390', homeId: '2', awayId: '1' } }), competition.competitionId, season);
    const team = await queryOne<{ id: number }>("SELECT id FROM teams WHERE provider_id='t_home'");
    const player = await queryOne<{ id: number }>("INSERT INTO players (provider,provider_id,name,team_id) VALUES ('pitchapi','p_example','Cầu thủ mẫu',$1) RETURNING id", [team!.id]);
    await query("INSERT INTO bsd_player_links (source_id,provider_id) VALUES ('77','p_example')");
    await query("INSERT INTO bsd_team_links (source_id,provider_id) VALUES ('1','t_home')");

    const meeting = { event_id: 390, date: '2026-06-01T14:00:00Z', home_team_id: 2, away_team_id: 1, home_score: 0, away_score: 2 };
    const matchStat = { player_id: 77, event_id: 390, team_id: 1, minutes_played: 90, rating: 7.4, goals: 1, goal_assist: 0 };
    let dossierCalls = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      switch (url.pathname) {
        case '/api/v2/events/400/h2h/': return Response.json({ recent_matches: [meeting, meeting,
          { ...meeting, event_id: 300, date: '2020-03-12T17:00:00Z', home_score: 1, away_score: 0 },
          { ...meeting, event_id: 398, date: '2026-06-02T17:00:00Z', home_score: null },
          { ...meeting, event_id: 402, date: '2026-10-02T17:00:00Z' },
          { ...meeting, event_id: 375, date: '2026-06-03T17:00:00Z', home_team_id: 9 },
        ] });
        case '/api/v2/players/77/': dossierCalls++; return Response.json({ id: 77, name: 'Cầu thủ mẫu', height_cm: 181,
          preferred_foot: 'left', market_value_eur: 4000, current_team: { id: 1, name: 'Home' } });
        case '/api/v2/players/77/career/': return Response.json({ player_id: 77, seasons: [{ season_id: 12, league_id: 1,
          team_id: 1, matches: 8, minutes: 600, goals: 4, assists: 3, avg_rating: 7.4 }] });
        case '/api/v2/players/77/transfers/': return Response.json({ player_id: 77, transfers: [{ id: 5, from_team_name: 'Club A',
          to_team_id: 1, to_team_name: 'Home', fee_eur: null, fee_description: 'free transfer', transfer_date: '2025-07-01' }] });
        case '/api/v2/players/77/market-value/': return Response.json({ player_id: 77, current_value_eur: 5000,
          history: [{ date: '2025-01-01', value_eur: 2000 }, { date: '2025-07-01', value_eur: 5000 }] });
        case '/api/v2/players/77/national-team/': return Response.json({ player_id: 77, national_team_id: 20, caps: 2, goals: 1 });
        case '/api/v2/leagues/1/seasons/': return Response.json({ league_id: 1, seasons: [{ id: 12, year: 2026 }] });
        case '/api/v2/players/77/stats/': return url.searchParams.get('offset') === '8'
          ? Response.json({ next: null, results: [{ ...matchStat, event_id: 300 }] })
          : Response.json({ next: 'next', results: [matchStat, { ...matchStat, event_id: 390, minutes_played: 0 }] });
        case '/api/v2/events/300/': return Response.json({ id: 300, event_date: '2020-03-12T17:00:00Z',
          home_team_id: 2, away_team_id: 1, home_team: 'Away', away_team: 'Home', status: 'finished', home_score: 1, away_score: 0 });
        default: assert.fail(`Unexpected request ${url.pathname}`);
      }
    };
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const get = async (path: string) => {
      const response = await before.fetch(`http://127.0.0.1:${address.port}/api${path}`);
      assert.equal(response.status, 200);
      return response.json();
    };
    const { headToHead } = await get(`/fixtures/${match.fixtureId}/h2h`);
    assert.equal(headToHead.source, 'Bzzoiro Sports Data');
    assert.deepEqual([headToHead.sampleSize, headToHead.homeWins, headToHead.awayWins], [2, 1, 1]);
    assert.equal(headToHead.meetings[0].fixtureId, previous.fixtureId);
    assert.equal(headToHead.meetings[0].awayGoals, 2);
    assert.equal(headToHead.meetings[1].fixtureId, null);
    const [detail] = await Promise.all([get(`/players/${player!.id}/profile`), get(`/players/${player!.id}/profile`)]);
    assert.equal(dossierCalls, 1);
    assert.equal(detail.bio.heightCm, 181);
    assert.equal(detail.career[0].year, 2026);
    assert.equal(detail.career[0].goals, 4);
    assert.equal(detail.currentValueEur, 5000);
    assert.equal(detail.values[0].valueEur, 5000);
    assert.equal(detail.transfers[0].feeEur, null);
    assert.equal(detail.nationalRecord.caps, 2);
    const history = await get(`/players/${player!.id}/matches`);
    assert.equal(history.items.length, 1);
    assert.equal(history.items[0].fixtureId, previous.fixtureId);
    assert.equal(history.nextOffset, 8);
    const more = await get(`/players/${player!.id}/matches?offset=8&source=bsd`);
    assert.equal(more.items[0].home.name, 'Away');
    assert.equal(more.items[0].fixtureId, null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = before.fetch;
    config.dataMode = before.mode;
    config.bsd.key = before.bsd;
    config.pitchApi.key = before.pitch;
    await pool.end();
  }
});
