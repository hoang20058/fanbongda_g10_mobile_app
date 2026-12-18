import { cache } from '../cache.js';
import { query, queryOne } from '../db/pool.js';
import { getProvider } from '../providers/index.js';
import { NFixtureAbsence, QuotaExceededError } from '../providers/types.js';
import { providerHealth } from '../sync/health.js';
import { foldVi } from '../util/text.js';
import { HttpError, log } from '../util/log.js';
import { playerPhotoUrl } from './playerIdentity.js';

const pending = new Map<string, Promise<NFixtureAbsence[] | null>>();

async function loadAbsences(providerFixtureId: string, finished: boolean): Promise<NFixtureAbsence[] | null> {
  const provider = getProvider();
  const load = provider.getFixtureAbsences?.bind(provider);
  if (!load) return null;
  const key = `absences:${provider.name}:${providerFixtureId}`;
  const cached = await cache.getJson<{ items: NFixtureAbsence[] | null }>(key);
  if (cached) return cached.items;
  if (providerHealth.isQuotaExhausted() || providerHealth.inBackoff()) return null;
  const existing = pending.get(key);
  if (existing) return existing;

  const request = (async () => {
    try {
      const items = await load(providerFixtureId);
      await cache.setJson(key, { items }, finished ? 86_400 : items === null ? 300 : 14_400);
      return items;
    } catch (error) {
      if (error instanceof QuotaExceededError) providerHealth.quotaExhausted(error.message);
      log.warn('lineup', 'Không lấy được dữ liệu cầu thủ vắng mặt', (error as Error).message);
      await cache.setJson(key, { items: null }, 300);
      return null;
    }
  })();
  pending.set(key, request);
  try {
    return await request;
  } finally {
    pending.delete(key);
  }
}

export async function fixtureAbsences(fixtureId: number) {
  const provider = getProvider();
  const fixture = await queryOne<{ provider_id: string; status_group: string; home: string; away: string; home_id: number; away_id: number }>(
    `SELECT f.provider_id, f.status_group, h.provider_id AS home, a.provider_id AS away,
            f.home_team_id AS home_id, f.away_team_id AS away_id
     FROM current_fixtures f JOIN teams h ON h.id = f.home_team_id JOIN teams a ON a.id = f.away_team_id
     WHERE f.id = $1 AND f.provider = $2`,
    [fixtureId, provider.name],
  );
  if (!fixture) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  const items = await loadAbsences(fixture.provider_id, fixture.status_group === 'finished');
  const playerIds = [...new Set((items ?? []).flatMap((item) =>
    (item.teamProviderId === fixture.home || item.teamProviderId === fixture.away) && item.playerProviderId
      ? [item.playerProviderId]
      : [],
  ))];
  const profiles = playerIds.length
    ? await query<{ id: number | null; provider_id: string; photo_url: string | null; position: string | null; source_team: number | null; source_number: number | null }>(
      `SELECT p.id, p.photo_url, source.provider_id, COALESCE(recent.position, p.position) AS position,
              COALESCE(recent.team_id, CASE WHEN f.status_group = 'scheduled' THEN p.team_id END) AS source_team,
              COALESCE(recent.number, CASE WHEN f.status_group = 'scheduled' AND (recent.team_id IS NULL OR recent.team_id = p.team_id) THEN p.number END) AS source_number
       FROM unnest($2::text[]) AS source(provider_id)
       CROSS JOIN current_fixtures f
       LEFT JOIN players p ON p.provider = $1 AND p.provider_id = source.provider_id
       LEFT JOIN LATERAL (
         SELECT ps.team_id, ps.number, ps.position FROM player_match_stats ps
         JOIN current_fixtures old ON old.id = ps.fixture_id
         WHERE ps.player_key = 'p:' || source.provider_id AND ps.minutes > 0
           AND old.provider = f.provider AND old.season_id = f.season_id AND old.kickoff_at <= f.kickoff_at
           AND ps.team_id IN (f.home_team_id, f.away_team_id)
         ORDER BY old.kickoff_at DESC, old.id DESC LIMIT 1
       ) recent ON TRUE
       WHERE f.id = $3`,
      [provider.name, playerIds, fixtureId],
    )
    : [];
  const profilesByProviderId = new Map(profiles.map((player) => [player.provider_id, player]));
  const forTeam = (teamId: string) => (items ?? [])
    .filter((item) => item.teamProviderId === teamId)
    .map((item) => {
      const profile = item.playerProviderId ? profilesByProviderId.get(item.playerProviderId) : undefined;
      const sameTeam = profile?.source_team === (teamId === fixture.home ? fixture.home_id : fixture.away_id);
      return {
        playerKey: item.playerProviderId ? `p:${item.playerProviderId}` : `n:${foldVi(item.name)}`,
        name: item.name,
        playerId: profile?.id ?? null,
        photoUrl: profile?.photo_url ?? item.photoUrl ?? playerPhotoUrl(provider.name, item.playerProviderId),
        number: (sameTeam ? profile?.source_number : null) ?? item.number ?? null,
        position: profile?.position ?? item.position ?? null,
        reason: item.reason,
        questionable: item.questionable,
      };
    });
  return { available: items !== null, home: forTeam(fixture.home), away: forTeam(fixture.away) };
}
