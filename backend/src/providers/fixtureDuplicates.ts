import { query, tx } from '../db/pool.js';
import { teamKey } from './modernMapping.js';

interface Candidate {
  id: number;
  provider_id: string;
  season_id: number;
  competition_id: number;
  type: string;
  kickoff_at: Date;
  home: string;
  away: string;
  home_id: string;
  away_id: string;
  bsd: boolean;
  linked_pitch: string | null;
}

/** Reconcile old databases where both adapters had already created their own fixture. */
export async function reconcileStoredFixtures() {
  return tx(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('fanthethao:fixture-duplicates'))");
    const rows = await query<Candidate>(`SELECT f.id,f.provider_id,f.season_id,f.competition_id,c.type,f.kickoff_at,
      h.name AS home,a.name AS away,h.provider_id AS home_id,a.provider_id AS away_id,
      b.fixture_id IS NOT NULL AS bsd,p.source_fixture_id AS linked_pitch
      FROM current_fixtures f JOIN competitions c ON c.id=f.competition_id
      JOIN teams h ON h.id=f.home_team_id JOIN teams a ON a.id=f.away_team_id
      LEFT JOIN fixture_provider_links b ON b.fixture_id=f.id AND b.source='bsd'
      LEFT JOIN fixture_provider_links p ON p.fixture_id=f.id AND p.source='pitchapi'
      WHERE f.provider='pitchapi' AND f.season_id IS NOT NULL`, [], db);
    const groups = new Map<string, Candidate[]>();
    for (const row of rows) {
      const key = JSON.stringify([row.competition_id, row.season_id, teamKey(row.home), teamKey(row.away)]);
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    let merged = 0;
    for (const group of groups.values()) {
      const primary = group.filter((row) => row.bsd);
      const legacy = group.filter((row) => !row.bsd && row.provider_id.startsWith('m_'));
      for (const fixture of primary) {
        const sameTime = (row: Candidate) => row.kickoff_at.getTime() === fixture.kickoff_at.getTime();
        const exact = legacy.filter(sameTime);
        const old = fixture.linked_pitch ? legacy.find((row) => row.provider_id === fixture.linked_pitch)
          : exact.length === 1 && primary.filter(sameTime).length === 1 ? exact[0]
          : fixture.type === 'league' && primary.length === 1 && legacy.length === 1 ? legacy[0] : undefined;
        if (!old || !fixture.provider_id.startsWith('bsd:')) continue;
        // A known Pitch identity takes precedence over name/time inference.
        const link = await db.query(`INSERT INTO fixture_provider_links
          (fixture_id,source,source_fixture_id,source_home_id,source_away_id)
          VALUES ($1,'pitchapi',$2,$3,$4) ON CONFLICT DO NOTHING`,
        [fixture.id, old.provider_id, old.home_id, old.away_id]);
        if (!link.rowCount && fixture.linked_pitch !== old.provider_id) continue;
        const result = await db.query('UPDATE fixtures SET canonical_fixture_id=$1 WHERE id=$2 AND canonical_fixture_id IS NULL', [fixture.id, old.id]);
        merged += result.rowCount ?? 0;
      }
    }
    return merged;
  });
}
