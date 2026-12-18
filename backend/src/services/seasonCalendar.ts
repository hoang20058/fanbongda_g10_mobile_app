import { queryOne } from '../db/pool.js';
import { currentProvider } from './fixtures.js';

/** Mốc xem lịch cho bộ dữ liệu chỉ gồm mùa cũ. Giờ máy chủ vẫn là giờ thực. */
export async function archivedCalendar(forDemo = false) {
  const provider = currentProvider();
  if (provider === 'replay') return null;
  const row = await queryOne<{ kickoff_at: Date; season_label: string; competition_name: string }>(
    `WITH supported_seasons AS (
       SELECT s.id, s.label, s.end_date, c.name
       FROM seasons s JOIN competitions c ON c.id = s.competition_id
       WHERE c.provider = $1 AND c.supported
     )
     SELECT f.kickoff_at, s.label AS season_label, s.name AS competition_name
     FROM current_fixtures f JOIN supported_seasons s ON s.id = f.season_id
     WHERE f.provider = $1 AND f.status_code = 'FT'
       AND (($2 AND f.has_detail AND EXISTS (SELECT 1 FROM match_events e WHERE e.fixture_id=f.id)) OR
         (NOT $2 AND s.end_date < CURRENT_DATE
       AND NOT EXISTS (SELECT 1 FROM supported_seasons WHERE end_date IS NULL OR end_date >= CURRENT_DATE)
       AND NOT EXISTS (
         SELECT 1 FROM current_fixtures active JOIN supported_seasons sa ON sa.id = active.season_id
         WHERE active.provider = $1 AND (
           active.status_group = 'live' OR
           (active.status_group = 'scheduled' AND active.kickoff_at >= now())
         )
       )))
     ORDER BY f.kickoff_at DESC, f.id DESC LIMIT 1`,
    [provider, forDemo],
  );
  return row ? {
    anchorAt: row.kickoff_at.toISOString(),
    seasonLabel: row.season_label,
    competitionName: row.competition_name,
  } : null;
}
