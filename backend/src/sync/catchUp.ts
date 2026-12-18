import { cache } from '../cache.js';
import { scoreFixture } from '../community/predictions.js';
import { pool, queryOne } from '../db/pool.js';
import type { BsdProvider } from '../providers/bsdProvider.js';
import type { NTeam } from '../providers/types.js';
import { summaryById } from '../services/fixtures.js';
import { gateway } from '../ws/gateway.js';
import { upsertCompetition, upsertFixtureBasic, upsertSeasonTeams } from './fixtureSync.js';

const SOURCE = 'bsd';
const LOCK = 'fanthethao:bsd:fixture-reconciliation';

/** Trả về mốc đã lưu, hoặc null nếu một backend khác đang đối chiếu cùng database. */
export async function catchUpFixtures(provider: BsdProvider): Promise<{ from: Date; through: Date; changed: number } | null> {
  const lock = await pool.connect();
  let locked = false;
  let discardConnection = false;
  try {
    locked = (await queryOne<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [LOCK], lock))!.locked;
    if (!locked) return null;
    const { started, checkpoint, initial } = (await queryOne<{ started: Date; checkpoint: Date | null; initial: Date }>(
      `SELECT clock_timestamp() AS started, (SELECT last_successful_sync_at FROM sync_checkpoints WHERE source=$1) AS checkpoint,
       LEAST(now() - interval '7 days', (SELECT min(f.kickoff_at) FROM current_fixtures f JOIN competitions c ON c.id=f.competition_id
         WHERE f.provider=$2 AND c.supported AND f.status_group IN ('scheduled','live') AND f.kickoff_at < now())) AS initial`,
      [SOURCE, provider.name], lock,
    ))!;
    // Chừa khoảng ngắn để nguồn kịp công bố thay đổi và tránh lệch đồng hồ với BSD.
    const target = new Date(Math.floor(started.getTime() / 1000) * 1000 - 30_000);
    const from = checkpoint ?? initial;
    if (target <= from) return { from, through: from, changed: 0 };
    let changed = 0;

    for await (const { competition, fixtures } of provider.reconcileFixtures(from, target)) {
      const ref = await upsertCompetition(provider.name, competition);
      if (!ref.supported) continue;
      const teamsBySeason = new Map<number, Map<string, NTeam>>();
      for (const fixture of fixtures) {
        const seasonId = ref.seasonIds.get(fixture.seasonYear)!;
        const teams = teamsBySeason.get(seasonId) ?? new Map<string, NTeam>();
        teams.set(fixture.home.providerId, fixture.home);
        teams.set(fixture.away.providerId, fixture.away);
        teamsBySeason.set(seasonId, teams);
      }
      for (const [seasonId, teams] of teamsBySeason) await upsertSeasonTeams(provider.name, seasonId, [...teams.values()]);

      for (const fixture of fixtures) {
        const result = await upsertFixtureBasic(provider.name, fixture, ref.competitionId, ref.seasonIds.get(fixture.seasonYear)!, started);
        // Chấm lại an toàn khi lần chạy trước dừng sau khi ghi trận nhưng chưa ghi điểm dự đoán.
        if (result.statusTo === 'finished' || result.statusTo === 'cancelled') await scoreFixture(result.fixtureId);
        if (!result.changed) continue;
        changed++;
        await cache.invalidate(`fixture:${result.fixtureId}:`);
        const summary = await summaryById(result.fixtureId);
        if (summary) gateway.broadcastFixture(summary);
      }
      if (fixtures.length) await cache.invalidate('fixtures:');
    }

    await lock.query(`INSERT INTO sync_checkpoints (source,last_successful_sync_at) VALUES ($1,$2)
      ON CONFLICT (source) DO UPDATE SET last_successful_sync_at=GREATEST(sync_checkpoints.last_successful_sync_at, EXCLUDED.last_successful_sync_at)`,
    [SOURCE, target]);
    return { from, through: target, changed };
  } finally {
    if (locked) {
      try { await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [LOCK]); }
      catch { discardConnection = true; }
    }
    lock.release(discardConnection);
  }
}
