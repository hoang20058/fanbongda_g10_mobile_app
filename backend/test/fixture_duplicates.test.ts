import './setup-env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pool, queryOne } from '../src/db/pool.js';
import { reconcileStoredFixtures } from '../src/providers/fixtureDuplicates.js';
import { fixtureLink } from '../src/providers/bsdIdentity.js';
import { summaries } from '../src/services/fixtures.js';
import { upsertCompetition, upsertFixtureBasic } from '../src/sync/fixtureSync.js';
import { AWAY, COMP, fixture, resetDb } from './helpers.js';

it('Chelsea – Liverpool FC: hai nguồn, một trận hiển thị, giữ ID Pitch để dự phòng và giữ lượt về', async () => {
  try {
    await resetDb();
    const c = await upsertCompetition('pitchapi', COMP);
    const add = (f: ReturnType<typeof fixture>) => upsertFixtureBasic('pitchapi', f, c.competitionId, c.seasonIds.get(2026)!);
    const original = fixture({ providerId: 'm_legacy', away: { ...AWAY, name: 'Liverpool' } });
    const old = await add(original);
    const current = await add({ ...original, providerId: 'bsd:42', away: { ...AWAY, providerId: 'bsd:1', name: 'Liverpool FC' },
      bsdLink: { id: '42', homeId: '13', awayId: '1' } });
    const reverse = await add({ ...original, providerId: 'm_reverse', home: original.away, away: original.home });
    assert.equal(await reconcileStoredFixtures(), 1);
    assert.equal(await reconcileStoredFixtures(), 0);
    assert.deepEqual((await summaries('TRUE', [])).map((f) => f.id), [current.fixtureId, reverse.fixtureId]);
    assert.equal((await fixtureLink('bsd:42', 'pitchapi'))?.id, 'm_legacy');
    assert.equal((await queryOne('SELECT canonical_fixture_id FROM fixtures WHERE id=$1', [old.fixtureId]))?.canonical_fixture_id, current.fixtureId);
  } finally {
    await pool.end();
  }
});
