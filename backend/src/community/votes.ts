import { query, queryOne, tx } from '../db/pool.js';
import { playerKeyOf } from '../sync/fixtureSync.js';
import { HttpError } from '../util/log.js';
import { playerPhotoUrl } from '../services/playerIdentity.js';

/**
 * FR17 — bình chọn cầu thủ được cộng đồng yêu thích trong trận (tách biệt giải cầu thủ xuất sắc chính thức).
 * Mở từ khi trận bắt đầu tới 15 phút sau khi kết thúc; mỗi người một phiếu, được đổi trước khi khóa.
 */

export const VOTE_CLOSE_AFTER_MIN = 15;

interface Window {
  open: boolean;
  opensAt: string | null;
  closesAt: string | null;
  reason: 'not_started' | 'closed' | 'not_played' | null;
}

async function voteWindow(fixtureId: number): Promise<Window> {
  const f = await queryOne<any>(
    `SELECT status_group, started_at, finished_at,
       (finished_at IS NOT NULL AND now() > finished_at + ($2::int * interval '1 minute')) AS past_close
     FROM fixtures WHERE id = $1`,
    [fixtureId, VOTE_CLOSE_AFTER_MIN],
  );
  if (!f) throw new HttpError(404, 'not_found', 'Không tìm thấy trận đấu');
  const closesAt = f.finished_at ? new Date(new Date(f.finished_at).getTime() + VOTE_CLOSE_AFTER_MIN * 60_000).toISOString() : null;
  const opensAt = f.started_at ? new Date(f.started_at).toISOString() : null;
  if (f.status_group === 'postponed' || f.status_group === 'cancelled') return { open: false, opensAt, closesAt, reason: 'not_played' };
  if (!f.started_at) return { open: false, opensAt, closesAt, reason: 'not_started' };
  if (f.status_group === 'finished' && (f.past_close || !f.finished_at)) return { open: false, opensAt, closesAt, reason: 'closed' };
  return { open: true, opensAt, closesAt, reason: null };
}

/** Ứng viên: đội hình xuất phát + cầu thủ dự bị đã vào sân (theo thống kê cầu thủ hoặc sự kiện thay người). */
async function candidates(fixtureId: number) {
  const f = await queryOne<any>('SELECT home_team_id, provider FROM fixtures WHERE id = $1', [fixtureId]);
  const lineups = await query<any>('SELECT team_id, start_xi, substitutes FROM fixture_lineups WHERE fixture_id = $1', [fixtureId]);
  const played = new Set(
    (await query<{ team_id: number; player_key: string }>('SELECT team_id, player_key FROM player_match_stats WHERE fixture_id = $1 AND minutes > 0', [fixtureId])).map(
      (r) => `${r.team_id}|${r.player_key}`,
    ),
  );
  const subIn = new Set(
    (await query<{ team_id: number; player_name: string }>(
      `SELECT team_id, player_name FROM match_events WHERE fixture_id = $1 AND type = 'SUBST' AND detail = 'SUBST_IN_OUT' AND status = 'active'`,
      [fixtureId],
    )).map((r) => `${r.team_id}|${r.player_name}`),
  );
  const out: { playerKey: string; name: string; number: number | null; position: string | null; photoUrl: string | null; teamId: number; side: 'home' | 'away' }[] = [];
  for (const l of lineups) {
    const side = l.team_id === f.home_team_id ? 'home' as const : 'away' as const;
    const add = (p: { providerId: string | null; name: string; number?: number | null; position?: string | null }) => out.push({
      playerKey: playerKeyOf(p.providerId, p.name), name: p.name, number: p.number ?? null,
      position: p.position ?? null, photoUrl: playerPhotoUrl(f.provider, p.providerId), teamId: l.team_id, side,
    });
    for (const p of l.start_xi ?? []) add(p);
    for (const p of l.substitutes ?? []) {
      const key = playerKeyOf(p.providerId, p.name);
      if (played.has(`${l.team_id}|${key}`) || subIn.has(`${l.team_id}|${p.name}`)) {
        add(p);
      }
    }
  }
  return out;
}

export async function getVotes(fixtureId: number, userId: number | null) {
  const w = await voteWindow(fixtureId);
  const list = await candidates(fixtureId);
  const counts = await query<{ team_id: number; player_key: string; n: number }>(
    'SELECT team_id, player_key, count(*)::int AS n FROM player_votes WHERE fixture_id = $1 GROUP BY team_id, player_key',
    [fixtureId],
  );
  const mine = userId ? await queryOne<{ team_id: number; player_key: string }>('SELECT team_id, player_key FROM player_votes WHERE fixture_id=$1 AND user_id=$2', [fixtureId, userId]) : null;
  const items = list
    .map((c) => ({ ...c, votes: counts.find((x) => x.team_id === c.teamId && x.player_key === c.playerKey)?.n ?? 0 }))
    .sort((a, b) => b.votes - a.votes || a.side.localeCompare(b.side) || (a.number ?? 99) - (b.number ?? 99));
  return {
    ...w,
    candidates: items,
    totalVotes: counts.reduce((s, x) => s + x.n, 0),
    mine: mine ? { teamId: mine.team_id, playerKey: mine.player_key } : null,
    note: 'Bình chọn của cộng đồng người dùng, tách biệt với danh hiệu cầu thủ xuất sắc chính thức của trận.',
  };
}

export async function castVote(fixtureId: number, userId: number, teamId: number, playerKey: string) {
  return tx(async (c) => {
    await c.query('SELECT 1 FROM fixtures WHERE id = $1 FOR SHARE', [fixtureId]);
    const w = await voteWindow(fixtureId);
    if (!w.open) {
      throw new HttpError(409, 'vote_closed', w.reason === 'not_started' ? 'Bình chọn mở khi trận đấu bắt đầu' : 'Bình chọn của trận này đã đóng');
    }
    const cand = (await candidates(fixtureId)).find((x) => x.teamId === teamId && x.playerKey === playerKey);
    if (!cand) throw new HttpError(400, 'bad_player', 'Cầu thủ không thuộc danh sách bình chọn của trận');
    await c.query(
      `INSERT INTO player_votes (fixture_id, user_id, team_id, player_key, player_name) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (fixture_id, user_id) DO UPDATE SET team_id = EXCLUDED.team_id, player_key = EXCLUDED.player_key,
         player_name = EXCLUDED.player_name, updated_at = now()`,
      [fixtureId, userId, teamId, playerKey, cand.name],
    );
  });
}
