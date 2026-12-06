import { bsdImage } from '../providers/bsdMapping.js';

export function playerPhotoUrl(provider: string, playerProviderId: string | null): string | null {
  const id = provider === 'pitchapi' ? playerProviderId?.match(/^bsd:(\d+)$/)?.[1] : null;
  return id ? bsdImage('player', id) : null;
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
