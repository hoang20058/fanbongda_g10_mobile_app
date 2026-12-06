import { query } from '../db/pool.js';
import { roundLabel } from '../util/text.js';
import type { FeedItem } from './rss.js';

/**
 * Bản tin mô phỏng cho chế độ phát lại (mục 10 của đặc tả: mọi dữ liệu mô phỏng phải có nhãn rõ ràng).
 * Mỗi bản tin được dựng HOÀN TOÀN từ dữ liệu đã lưu (lịch, bảng xếp hạng, diễn biến đã xác nhận) —
 * không thêm trích dẫn, nhận định hay sự kiện ngoài nguồn. Ứng dụng hiển thị nhãn "Bản tin mô phỏng".
 */

export interface ReplayNewsItem extends FeedItem {
  teamIds: number[];
  fixtureId: number;
}

/** "19:15 ngày 24/11" theo giờ Việt Nam (UTC+7, không đổi giờ theo mùa). */
const pad = (n: number) => String(n).padStart(2, '0');
const when = (d: Date) => {
  const ict = new Date(d.getTime() + 7 * 3600_000);
  return `${pad(ict.getUTCHours())}:${pad(ict.getUTCMinutes())} ngày ${pad(ict.getUTCDate())}/${pad(ict.getUTCMonth() + 1)}`;
};

const FORM_VI: Record<string, string> = { W: 'T', D: 'H', L: 'B' };
const formVi = (form: string | null) => (form ? form.split('').map((c) => FORM_VI[c] ?? c).join('-') : null);
const minuteText = (m: number, extra: number | null) => (extra ? `${m}+${extra}'` : `${m}'`);

function competitionRound(comp: string, round: string | null) {
  const r = roundLabel(round);
  return r ? `${r} ${comp}` : comp;
}

export async function replayNewsItems(now = new Date()): Promise<ReplayNewsItem[]> {
  const fixtures = await query<any>(
    `SELECT f.id, f.provider_id, f.kickoff_at, f.status_group, f.status_code, f.round, f.season_id,
            f.home_goals, f.away_goals, f.finished_at, f.venue_name, f.home_team_id, f.away_team_id,
            th.name AS home_name, ta.name AS away_name, c.name AS comp_name
     FROM fixtures f
     JOIN teams th ON th.id = f.home_team_id
     JOIN teams ta ON ta.id = f.away_team_id
     JOIN competitions c ON c.id = f.competition_id AND c.supported
     WHERE f.provider = 'replay' AND (
       (f.status_group = 'scheduled' AND f.kickoff_at BETWEEN $1::timestamptz - interval '3 hours' AND $1::timestamptz + interval '48 hours')
       OR (f.status_group = 'finished' AND COALESCE(f.finished_at, f.kickoff_at + interval '115 minutes') BETWEEN $1::timestamptz - interval '72 hours' AND $1::timestamptz)
       OR (f.status_group IN ('postponed', 'cancelled') AND f.kickoff_at BETWEEN $1::timestamptz - interval '72 hours' AND $1::timestamptz + interval '72 hours')
     )
     ORDER BY f.kickoff_at`,
    [now],
  );
  if (!fixtures.length) return [];

  const ids = fixtures.map((f) => f.id);
  const seasonIds = [...new Set(fixtures.map((f) => f.season_id).filter((x) => x !== null))];
  const standings = seasonIds.length
    ? await query<{ season_id: number; team_id: number; rank: number; points: number; form: string | null }>(
        'SELECT season_id, team_id, rank, points, form FROM standings WHERE season_id = ANY($1::bigint[])',
        [seasonIds],
      )
    : [];
  const events = await query<any>(
    `SELECT fixture_id, type, detail, minute, extra_minute, team_id, player_name, status FROM match_events
     WHERE fixture_id = ANY($1::bigint[]) ORDER BY minute, COALESCE(extra_minute, 0), id`,
    [ids],
  );

  const out: ReplayNewsItem[] = [];
  for (const f of fixtures) {
    const teams = [Number(f.home_team_id), Number(f.away_team_id)];
    const kickoff = new Date(f.kickoff_at);
    const base = { teamIds: teams, fixtureId: Number(f.id), url: null, imageUrl: null };
    const where = competitionRound(f.comp_name, f.round);

    if (f.status_group === 'scheduled') {
      const st = (teamId: number, name: string) => {
        const s = standings.find((x) => x.season_id === f.season_id && x.team_id === teamId);
        if (!s) return null;
        const form = formVi(s.form);
        return `${name} đứng thứ ${s.rank} với ${s.points} điểm${form ? ` (5 trận gần nhất: ${form})` : ''}`;
      };
      const table = [st(teams[0], f.home_name), st(teams[1], f.away_name)].filter(Boolean);
      out.push({
        ...base,
        guid: `preview:${f.provider_id}`,
        title: `Trước trận: ${f.home_name} – ${f.away_name}`,
        summary:
          `${where}: ${f.home_name} tiếp ${f.away_name} lúc ${when(kickoff)}${f.venue_name ? ` trên sân ${f.venue_name}` : ''}.` +
          (table.length ? ` Trên bảng xếp hạng, ${table.join('; ')}.` : ''),
        publishedAt: new Date(Math.min(now.getTime(), kickoff.getTime() - 24 * 3600_000)),
      });
      continue;
    }

    if (f.status_group === 'postponed' || f.status_group === 'cancelled') {
      const word = f.status_group === 'postponed' ? 'bị hoãn' : 'bị hủy';
      out.push({
        ...base,
        guid: `status:${f.provider_id}:${f.status_group}`,
        title: `Trận ${f.home_name} – ${f.away_name} ${word}`,
        summary:
          `Nguồn dữ liệu cập nhật trận ${f.home_name} – ${f.away_name} (${where}, dự kiến ${when(kickoff)}) ${word}.` +
          (f.status_group === 'postponed'
            ? ' Lịch thi đấu mới sẽ được cập nhật khi nguồn công bố.'
            : ' Dự đoán tỉ số của trận này không được tính điểm.'),
        publishedAt: new Date(Math.min(now.getTime(), kickoff.getTime() - 2 * 3600_000)),
      });
      continue;
    }

    // Kết quả: chỉ dùng diễn biến đang có hiệu lực (bàn bị VAR hủy không được tính là bàn thắng)
    const ev = events.filter((e) => Number(e.fixture_id) === Number(f.id));
    const active = ev.filter((e) => e.status === 'active');
    const goals = active.filter((e) => e.type === 'GOAL' && e.detail !== 'MISSED_PENALTY');
    const scorersFor = (teamId: number) =>
      goals
        .filter((g) => (g.detail === 'OWN_GOAL' ? Number(g.team_id) !== teamId : Number(g.team_id) === teamId))
        .map((g) => {
          const note = g.detail === 'PENALTY_GOAL' ? ', phạt đền' : g.detail === 'OWN_GOAL' ? ', phản lưới nhà' : '';
          return `${g.player_name ?? 'Không rõ cầu thủ'} (${minuteText(g.minute, g.extra_minute)}${note})`;
        });
    const parts: string[] = [`Kết thúc trận đấu thuộc ${where}.`];
    const hs = scorersFor(teams[0]);
    const as = scorersFor(teams[1]);
    if (hs.length) parts.push(`Ghi bàn cho ${f.home_name}: ${hs.join(', ')}.`);
    if (as.length) parts.push(`Ghi bàn cho ${f.away_name}: ${as.join(', ')}.`);
    if (!hs.length && !as.length && f.home_goals === 0 && f.away_goals === 0) parts.push('Hai đội không có bàn thắng nào.');
    const nameOf = (teamId: number) => (Number(teamId) === teams[0] ? f.home_name : f.away_name);
    const reds = active.filter((e) => e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW'));
    if (reds.length) {
      parts.push(`Thẻ đỏ: ${reds.map((r) => `${r.player_name ?? 'Không rõ cầu thủ'} (${nameOf(r.team_id)}, ${minuteText(r.minute, r.extra_minute)}${r.detail === 'SECOND_YELLOW' ? ', thẻ vàng thứ hai' : ''})`).join(', ')}.`);
    }
    for (const v of active.filter((e) => e.type === 'VAR' && e.detail === 'VAR_GOAL_CANCELLED')) {
      parts.push(`Một bàn thắng của ${nameOf(v.team_id)} bị hủy sau khi VAR kiểm tra (${minuteText(v.minute, v.extra_minute)}).`);
    }
    if (f.status_code === 'PEN') parts.push('Trận đấu được phân định bằng loạt sút luân lưu.');
    if (f.status_code === 'AET') parts.push('Trận đấu phải đá hiệp phụ.');
    const finishedAt = f.finished_at ? new Date(f.finished_at) : new Date(kickoff.getTime() + 115 * 60_000);
    out.push({
      ...base,
      guid: `recap:${f.provider_id}`,
      title: `${f.home_name} ${f.home_goals ?? '-'}-${f.away_goals ?? '-'} ${f.away_name}`,
      summary: parts.join(' '),
      publishedAt: new Date(Math.min(now.getTime(), finishedAt.getTime())),
    });
  }
  return out;
}
