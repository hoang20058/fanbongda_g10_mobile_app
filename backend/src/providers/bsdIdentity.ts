import { pool, query, queryOne, type Db } from '../db/pool.js';
import { foldVi } from '../util/text.js';
import { bsdTeam, type BsdMatch, type BsdPlayer } from './bsdMapping.js';
import { teamKey } from './modernMapping.js';
import type { NTeam } from './types.js';

export interface FixtureLink { id: string; homeId: string; awayId: string; replacesId?: string }

export async function fixtureLink(providerId: string, source: 'bsd' | 'pitchapi' = 'bsd'): Promise<FixtureLink | null> {
  return queryOne<FixtureLink>(`SELECT l.source_fixture_id AS id, l.source_home_id AS "homeId", l.source_away_id AS "awayId"
    FROM fixture_provider_links l JOIN fixtures f ON f.id = l.fixture_id
    WHERE f.provider = 'pitchapi' AND f.provider_id = $1 AND l.source = $2`, [providerId, source]);
}

export async function saveFixtureLink(providerId: string, link: FixtureLink, source: 'bsd' | 'pitchapi' = 'bsd', db: Db = pool) {
  await query(`INSERT INTO fixture_provider_links (fixture_id, source, source_fixture_id, source_home_id, source_away_id)
    SELECT id,$5,$2,$3,$4 FROM fixtures WHERE provider='pitchapi' AND provider_id=$1
    ON CONFLICT DO NOTHING`, [providerId, link.id, link.homeId, link.awayId, source], db);
  if (link.replacesId) {
    await query(`UPDATE fixture_provider_links l SET source_fixture_id=$2
      FROM fixtures f WHERE f.id=l.fixture_id AND f.provider='pitchapi' AND f.provider_id=$1
      AND l.source=$3 AND l.source_fixture_id=$4 AND l.source_home_id=$5 AND l.source_away_id=$6`,
    [providerId, link.id, source, link.replacesId, link.homeId, link.awayId], db);
  }
}

export async function resolveBsdTeams(matches: BsdMatch[]): Promise<Map<string, NTeam>> {
  const teams = new Map<string, string>();
  for (const f of matches) for (const [id, name] of [[f.home_team_id, f.home_team], [f.away_team_id, f.away_team]] as const) {
    if (id > 0 && typeof name === 'string' && name.trim()) teams.set(String(id), name);
  }
  return resolveBsdTeamNames(teams);
}

export async function resolveBsdTeamNames(teams: Map<string, string>): Promise<Map<string, NTeam>> {
  const stored = await query<{ provider_id: string; name: string; logo_url: string | null; source_id: string | null }>(
    `SELECT t.provider_id, t.name, t.logo_url, l.source_id FROM teams t
     LEFT JOIN bsd_team_links l ON l.provider_id = t.provider_id WHERE t.provider = 'pitchapi'`,
  );
  const result = new Map<string, NTeam>();
  for (const [id, name] of teams) {
    const known = stored.find((row) => row.source_id === id);
    const candidates = stored.filter((row) => !row.source_id && teamKey(row.name) === teamKey(name));
    const unambiguous = candidates.length === 1 && [...teams.values()].filter((n) => teamKey(n) === teamKey(name)).length === 1;
    const preferred = known ?? (unambiguous ? candidates[0] : undefined);
    const providerId = preferred?.provider_id ?? `bsd:${id}`;
    await query(`INSERT INTO bsd_team_links (source_id, provider_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, providerId]);
    const link = await queryOne<{ provider_id: string }>('SELECT provider_id FROM bsd_team_links WHERE source_id=$1', [id]);
    if (!link) continue;
    const existing = stored.find((t) => t.provider_id === link.provider_id);
    const team = bsdTeam(id, name, link.provider_id);
    team.logoUrl = existing?.logo_url ?? team.logoUrl;
    result.set(id, team);
  }
  return result;
}

export async function resolveBsdPlayers(teamProviderId: string, entries: BsdPlayer[]) {
  const wanted = new Map(entries.filter((p) => p.id && p.name?.trim()).map((p) => [String(p.id), p]));
  const existing = await query<{ provider_id: string; search_name: string; source_id: string | null }>(
    `SELECT p.provider_id,p.search_name,l.source_id FROM players p
     LEFT JOIN bsd_player_links l ON l.provider_id=p.provider_id
     JOIN teams t ON t.id=p.team_id WHERE p.provider='pitchapi' AND t.provider='pitchapi' AND t.provider_id=$1`, [teamProviderId],
  );
  const result = new Map<string, string>();
  for (const [id, player] of wanted) {
    const key = foldVi(player.name);
    const candidates = existing.filter((p) => p.search_name === key && !p.source_id);
    const match = candidates.length === 1 && [...wanted.values()].filter((p) => foldVi(p.name) === key).length === 1;
    const canonical = existing.find((p) => p.source_id === id)?.provider_id ?? (match ? candidates[0].provider_id : `bsd:${id}`);
    await query('INSERT INTO bsd_player_links (source_id,provider_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, canonical]);
    const link = await queryOne<{ provider_id: string }>('SELECT provider_id FROM bsd_player_links WHERE source_id=$1', [id]);
    if (link) result.set(id, link.provider_id);
  }
  return result;
}
