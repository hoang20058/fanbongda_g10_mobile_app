export function playerPhotoUrl(provider: string, playerProviderId: string | null): string | null {
  return provider === 'api-football' && playerProviderId && /^\d+$/.test(playerProviderId)
    ? `https://media.api-sports.io/football/players/${playerProviderId}.png`
    : null;
}

export function playerIdentity(row: {
  id: number;
  name: string;
  number: number | null;
  position: string | null;
  provider: string;
  provider_id: string | null;
  photo_url?: string | null;
  team_id?: number | null;
  team_name?: string | null;
}) {
  return {
    id: row.id, name: row.name, number: row.number, position: row.position,
    photoUrl: row.photo_url ?? playerPhotoUrl(row.provider, row.provider_id),
    teamId: row.team_id ?? null, teamName: row.team_name ?? null,
  };
}
