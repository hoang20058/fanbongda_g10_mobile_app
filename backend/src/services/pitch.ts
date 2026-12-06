import { query, queryOne } from '../db/pool.js';
import { getProvider } from '../providers/index.js';
import { HttpError } from '../util/log.js';

/**
 * P2 — FR19 (sơ đồ cú sút, heatmap) và FR20 (theo dõi trận trên sân theo sự kiện).
 * Chỉ trả tọa độ khi nguồn có tọa độ cho trận; nếu không, trả lý do để ứng dụng hiển thị
 * "nguồn không hỗ trợ" thay vì tự dựng bản đồ từ số tổng (điều đặc tả cấm).
 */

const OUTCOMES = ['goal', 'saved', 'blocked', 'off_target'] as const;

export async function pitchData(fixtureId: number) {
  const f = await queryOne<any>(
    `SELECT f.id, f.provider, f.status_group, f.coords_source, f.data_version, f.home_team_id, f.away_team_id,
            th.name AS home_name, th.short_name AS home_short, th.logo_url AS home_logo,
            ta.name AS away_name, ta.short_name AS away_short, ta.logo_url AS away_logo
     FROM fixtures f JOIN teams th ON th.id = f.home_team_id JOIN teams ta ON ta.id = f.away_team_id WHERE f.id = $1`,
    [fixtureId],
  );
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');

  const providerLabel = f.coords_source ?? (f.provider === getProvider().name ? getProvider().coordinatesLabel ?? null : null);
  const available = f.coords_source !== null;
  const sideOf = (teamId: number) => (Number(teamId) === Number(f.home_team_id) ? 'home' : 'away');

  const shots = available
    ? (await query<any>('SELECT * FROM match_shots WHERE fixture_id = $1 ORDER BY seq', [fixtureId])).map((s) => ({
        teamId: s.team_id,
        side: sideOf(s.team_id),
        playerName: s.player_name,
        minute: s.minute,
        extraMinute: s.extra_minute,
        x: Number(s.x),
        y: Number(s.y),
        outcome: s.outcome as (typeof OUTCOMES)[number],
        situation: s.situation,
      }))
    : [];
  const heatmaps = available
    ? (await query<any>('SELECT * FROM player_heatmaps WHERE fixture_id = $1 ORDER BY team_id, touches DESC, player_name', [fixtureId])).map((h) => ({
        teamId: h.team_id,
        side: sideOf(h.team_id),
        playerKey: h.player_key,
        playerName: h.player_name,
        cols: h.cols,
        rows: h.rows,
        cells: h.cells as number[][],
        touches: h.touches,
      }))
    : [];

  const totals = (side: 'home' | 'away') => {
    const mine = shots.filter((s) => s.side === side);
    return {
      shots: mine.length,
      onTarget: mine.filter((s) => s.outcome === 'goal' || s.outcome === 'saved').length,
      goals: mine.filter((s) => s.outcome === 'goal').length,
      blocked: mine.filter((s) => s.outcome === 'blocked').length,
      offTarget: mine.filter((s) => s.outcome === 'off_target').length,
    };
  };

  let note: string;
  if (!providerLabel) {
    note = 'Nguồn dữ liệu hiện tại không cung cấp tọa độ cú sút hay vị trí cầu thủ, nên ứng dụng không vẽ sơ đồ cú sút và heatmap. Phần theo dõi trên sân chỉ dựa vào diễn biến sự kiện.';
  } else if (!available) {
    note = f.status_group === 'postponed' || f.status_group === 'cancelled' ? 'Trận không diễn ra nên không có dữ liệu tọa độ.' : 'Nguồn chưa có dữ liệu tọa độ cho trận này.';
  } else if (f.status_group === 'scheduled') {
    note = 'Trận chưa bắt đầu — sơ đồ sẽ cập nhật khi có cú sút đầu tiên.';
  } else {
    note = `Nguồn tọa độ: ${f.coords_source}.`;
  }

  return {
    fixtureId: f.id,
    version: f.data_version,
    providerSupports: providerLabel !== null,
    available,
    isSample: available && f.provider === 'replay',
    sourceLabel: f.coords_source ?? providerLabel,
    note,
    home: { id: f.home_team_id, name: f.home_name, shortName: f.home_short, logoUrl: f.home_logo },
    away: { id: f.away_team_id, name: f.away_name, shortName: f.away_short, logoUrl: f.away_logo },
    totals: { home: totals('home'), away: totals('away') },
    shots,
    heatmaps,
  };
}
