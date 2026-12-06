import { bsdId, bsdImage, bsdMatchState, type BsdMatch, type BsdPlayer } from './bsdMapping.js';
import { numeric, string } from './modernMapping.js';
import type { ProviderHttp } from './providerHttp.js';

type Team = { id: number; name: string };
type Bio = BsdPlayer & {
  date_of_birth?: string; height_cm?: number; weight_kg?: number; preferred_foot?: string;
  specific_position?: string; positions_detailed?: string[]; current_team?: Team; national_team?: Team;
  contract_until?: string; market_value_eur?: number; availability?: string; injury_type?: string;
  injury_expected_return?: string;
};
type CareerRow = { season_id: number; league_id: number | null; team_id: number | null;
  matches: number; minutes: number; goals: number; assists: number; avg_rating: number | null };
type Transfer = { id: number; transfer_date: string | null; from_team_id: number | null; to_team_id: number | null;
  from_team_name: string; to_team_name: string; fee_eur: number | null; fee_description: string };
type MatchStat = { player_id: number; event_id: number; team_id: number; minutes_played: number; rating: number | null;
  goals: number; goal_assist: number; yellow_card: number; red_card: number; market_value_eur: number | null };

export const playerClub = (id: unknown, name: unknown) => {
  const title = string(name), sourceId = bsdId(id);
  return title ? { sourceId, name: title, logoUrl: sourceId ? bsdImage('team', sourceId) : null } : null;
};

export async function bsdPlayerBio(http: ProviderHttp, id: string) {
  const bio = await http.optional<Bio>(`/players/${id}/`, [404]);
  if (!bio || String(bio.id) !== id) return null;
  return { name: string(bio.name), photoUrl: bsdImage('player', id), nationality: string(bio.nationality),
    position: string(bio.specific_position) ?? string(bio.position), number: numeric(bio.jersey_number),
    positions: Array.isArray(bio.positions_detailed) ? bio.positions_detailed.flatMap((p) => string(p) ?? []) : [],
    birthDate: string(bio.date_of_birth), heightCm: numeric(bio.height_cm), weightKg: numeric(bio.weight_kg),
    preferredFoot: string(bio.preferred_foot), currentClub: playerClub(bio.current_team?.id, bio.current_team?.name),
    nationalClub: playerClub(bio.national_team?.id, bio.national_team?.name), contractUntil: string(bio.contract_until),
    currentValueEur: numeric(bio.market_value_eur), availability: string(bio.availability),
    injuryReason: string(bio.injury_type), expectedReturn: string(bio.injury_expected_return) };
}

export async function bsdPlayerCareer(http: ProviderHttp, id: string) {
  const data = await http.optional<{ player_id: number; seasons: CareerRow[] }>(`/players/${id}/career/`, [404]);
  return String(data?.player_id) === id && Array.isArray(data?.seasons) ? data.seasons : null;
}

export async function bsdPlayerTransfers(http: ProviderHttp, id: string) {
  const data = await http.optional<{ player_id: number; transfers: Transfer[] }>(`/players/${id}/transfers/`, [404]);
  if (String(data?.player_id) !== id || !Array.isArray(data?.transfers)) return null;
  return data.transfers.filter((t) => bsdId(t.id)).map((t) => ({ id: t.id, date: string(t.transfer_date),
    from: playerClub(t.from_team_id, t.from_team_name), to: playerClub(t.to_team_id, t.to_team_name),
    feeEur: numeric(t.fee_eur), feeDescription: string(t.fee_description) }));
}

export async function bsdPlayerValues(http: ProviderHttp, id: string) {
  const data = await http.optional<{ player_id: number; current_value_eur: number; history: { date: string; value_eur: number }[] }>(
    `/players/${id}/market-value/`, [404]);
  if (String(data?.player_id) !== id || !Array.isArray(data?.history)) return null;
  return { currentValueEur: numeric(data.current_value_eur),
    history: data.history.flatMap((row) => !string(row.date) || !Number.isFinite(Date.parse(row.date)) || numeric(row.value_eur) === null
      ? [] : [{ date: row.date, valueEur: numeric(row.value_eur)! }]).sort((a, b) => b.date.localeCompare(a.date)) };
}

export async function bsdPlayerNationalRecord(http: ProviderHttp, id: string) {
  const data = await http.optional<{ player_id: number; national_team_id: number | null; caps: number; goals: number; last_appearance: string | null }>(
    `/players/${id}/national-team/`, [404]);
  if (!data || String(data.player_id) !== id || !bsdId(data.national_team_id)) return null;
  return { caps: numeric(data.caps), goals: numeric(data.goals), lastAppearance: string(data.last_appearance) };
}

export async function bsdPlayerMatchStats(http: ProviderHttp, id: string, offset: number, limit: number) {
  const data = await http.optional<{ results: MatchStat[]; next: string | null }>(`/players/${id}/stats/`, [404],
    { limit: String(limit), offset: String(offset) });
  if (!Array.isArray(data?.results)) return null;
  return { nextOffset: data.next ? offset + limit : null, rows: data.results.flatMap((row) => {
    const eventId = bsdId(row.event_id);
    if (!eventId || String(row.player_id) !== id || !(row.minutes_played > 0)) return [];
    return [{ eventId, teamId: bsdId(row.team_id), minutes: row.minutes_played, rating: numeric(row.rating), goals: numeric(row.goals),
      assists: numeric(row.goal_assist), yellow: numeric(row.yellow_card), red: numeric(row.red_card) }];
  }) };
}

export async function bsdPlayerEvent(http: ProviderHttp, id: string) {
  const row = await http.optional<BsdMatch>(`/events/${id}/`, [404]);
  if (String(row?.id) !== id || !row?.event_date || !Number.isFinite(Date.parse(row.event_date))) return null;
  const home = playerClub(row.home_team_id, row.home_team), away = playerClub(row.away_team_id, row.away_team);
  if (!home || !away) return null;
  const state = bsdMatchState(row);
  return { kickoffAt: new Date(row.event_date).toISOString(), home, away, homeGoals: state?.homeGoals ?? null, awayGoals: state?.awayGoals ?? null };
}
