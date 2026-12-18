import { randomInt } from 'node:crypto';
import { query } from '../db/pool.js';
import type { NFixtureDetail } from '../providers/types.js';
import { gateway } from '../ws/gateway.js';
import { log } from '../util/log.js';
import { foldVi } from '../util/text.js';
import { currentProvider, fixtureDetail, type EventDTO, type FixtureDetailDTO, type FixtureSummaryDTO } from './fixtures.js';
import { archivedCalendar } from './seasonCalendar.js';

const minute = 60_000;
// Mốc suy ra khi bản ghi không có thời điểm giao bóng hiệp hai.
const halfBreak = 15 * minute;
const zoneOffset = 7 * 60 * minute;
let timer: NodeJS.Timeout | undefined;
let clock: { start: number; realStart: number; speed: number; season: string } | undefined;
interface ArchiveMatch {
  original: FixtureDetailDTO;
  snapshots: NFixtureDetail[];
  kickoff: number;
  half: number;
  secondHalf: number;
  finish: number;
  events: { at: number; event: EventDTO }[];
  runningScore: boolean;
  version: number;
}
const matches = new Map<number, ArchiveMatch>();
let previousTime = 0;
let ticking = false;

export const archiveDemoEnabled = () => process.env.FAN_ARCHIVE_DEMO === '1';
export const archiveNow = () => clock ? clock.start + (Date.now() - clock.realStart) * clock.speed : Date.now();
export const archiveClockInfo = () => clock ? { now: new Date(archiveNow()).toISOString(), speed: clock.speed, season: clock.season } : null;

function tally(events: EventDTO[]) {
  const score = [0, 0];
  for (const event of events) {
    if (event.type !== 'GOAL' || event.status === 'cancelled' || event.detail === 'MISSED_PENALTY' || !event.side) continue;
    const side = event.side === 'home' ? 0 : 1;
    score[event.detail === 'OWN_GOAL' ? 1 - side : side]++;
  }
  return score;
}

function playedMinute(m: ArchiveMatch, now: number): number {
  const inSecondHalf = now >= m.secondHalf;
  const from = inSecondHalf ? m.secondHalf : m.kickoff;
  return (inSecondHalf ? 45 : 0) + Math.floor((now - from) / minute);
}

function snapshotAt(m: ArchiveMatch, now: number) {
  if (now < m.kickoff) return undefined;
  const second = now >= m.secondHalf;
  const played = playedMinute(m, now);
  return m.snapshots.filter(({ fixture: f }) =>
    f.elapsed != null && f.elapsed + (f.elapsedExtra ?? 0) <= played &&
    (second || f.statusCode === '1H' || (now >= m.half && f.statusCode === 'HT')),
  ).at(-1);
}

export function archiveDetail(id: number, now = archiveNow()): FixtureDetailDTO | undefined {
  const m = matches.get(id);
  if (!m) return;
  if (now >= m.finish) return {
    ...m.original, fixture: { ...m.original.fixture, version: m.version }, dataVersion: m.version,
  };
  const before = now < m.kickoff;
  const ht = now >= m.half && now < m.secondHalf;
  const second = now >= m.secondHalf;
  const played = playedMinute(m, now);
  const elapsed = before ? null : ht ? 45 : Math.min(second ? 90 : 45, played);
  const events = m.events.filter((x) => x.at <= now).map((x) => x.event);
  const score = tally(events);
  const snapshot = snapshotAt(m, now);
  const stats = snapshot?.stats ?? [];
  return {
    ...m.original,
    fixture: {
      ...m.original.fixture,
      version: m.version,
      status: { code: before ? 'NS' : ht ? 'HT' : second ? '2H' : '1H', group: before ? 'scheduled' : 'live',
        elapsed, extra: !before && !ht && elapsed !== null && played > elapsed ? played - elapsed : null },
      score: {
        home: !before && m.runningScore ? score[0] : null, away: !before && m.runningScore ? score[1] : null,
        htHome: now >= m.half ? m.original.fixture.score.htHome : null,
        htAway: now >= m.half ? m.original.fixture.score.htAway : null,
        ftHome: null, ftAway: null,
      },
    },
    events: { available: true, items: events },
    stats: { available: stats.length > 0, items: stats },
    dataVersion: m.version, stale: false, staleReason: null,
  };
}

export function archiveSummary(fixture: FixtureSummaryDTO, now = archiveNow()) {
  return archiveDetail(fixture.id, now)?.fixture ?? fixture;
}

export const archiveActiveFixture = (id: number) => {
  const m = matches.get(id);
  return !!m && archiveNow() < m.finish;
};

export function archivePlayerStats(id: number) {
  const match = matches.get(id);
  const now = archiveNow();
  if (!match || now >= match.finish) return undefined;
  const snapshot = snapshotAt(match, now);
  const players = snapshot?.players ?? [];
  const team = (providerId: string) => players.filter((p) => p.teamProviderId === providerId).map((p) => ({
    ...p, playerKey: p.playerProviderId ? `p:${p.playerProviderId}` : `n:${foldVi(p.name)}`,
    ratingSource: p.rating === null ? null : snapshot?.ratingSource ?? 'PitchAPI',
  }));
  const ratingsAvailable = players.some((p) => p.rating !== null);
  return { available: players.length > 0, ratingsAvailable, ratingSource: ratingsAvailable ? snapshot?.ratingSource ?? 'PitchAPI' : null,
    home: snapshot ? team(snapshot.fixture.home.providerId) : [], away: snapshot ? team(snapshot.fixture.away.providerId) : [],
    previousHome: [], previousAway: [] };
}

async function notify(f: FixtureSummaryDTO, type: 'kickoff' | 'goal' | 'red_card' | 'full_time', title: string, body: string) {
  const users = await query<{ user_id: number }>(
    `SELECT DISTINCT fl.user_id FROM follows fl
     LEFT JOIN notification_preferences p ON p.user_id = fl.user_id
     WHERE ((fl.target_type = 'team' AND fl.target_id IN ($1,$2))
       OR (fl.target_type = 'competition' AND fl.target_id = $3))
       AND COALESCE(p.enabled, TRUE) AND COALESCE(p.${type}, TRUE)`,
    [f.home.id, f.away.id, f.competition.id],
  );
  for (const { user_id } of users) gateway.sendToUser(user_id, {
    type: 'notification',
    notification: { id: randomInt(1, 2 ** 32), fixtureId: f.id, type, title: `Demo · ${title}`, body },
  });
}

async function tick() {
  if (ticking) return;
  ticking = true;
  const now = archiveNow();
  const from = previousTime;
  previousTime = now;
  const crossed = (at: number) => from < at && at <= now;
  try {
    for (const [id, m] of matches) {
      if (now < m.kickoff || from >= m.finish) continue;
      const changedMinute = Math.floor((now - m.kickoff) / minute) !== Math.floor((from - m.kickoff) / minute);
      if (!changedMinute && !crossed(m.finish)) continue;
      m.version++;
      const view = archiveDetail(id, now)!;
      const f = view.fixture;
      gateway.broadcastFixture(f, true);
      const teams = `${f.home.name} – ${f.away.name}`;
      if (crossed(m.kickoff)) await notify(f, 'kickoff', 'Trận đấu bắt đầu', teams);
      for (const { at, event: e } of m.events) {
        if (!crossed(at) || e.status === 'cancelled') continue;
        if (e.type === 'GOAL' && e.detail !== 'MISSED_PENALTY') {
          await notify(f, 'goal', 'Bàn thắng', `${teams} · ${e.playerName ?? 'Cầu thủ'} phút ${e.minute}${e.extraMinute ? `+${e.extraMinute}` : ''}`);
        } else if (e.type === 'CARD' && (e.detail === 'RED' || e.detail === 'SECOND_YELLOW')) {
          await notify(f, 'red_card', 'Thẻ đỏ', `${teams} · ${e.playerName ?? 'Cầu thủ'} phút ${e.minute}`);
        }
      }
      if (crossed(m.finish)) await notify(f, 'full_time', 'Kết thúc trận', `${f.home.name} ${f.score.home ?? '–'}–${f.score.away ?? '–'} ${f.away.name}`);
    }
  } finally {
    ticking = false;
  }
}

export async function startArchiveDemo() {
  const calendar = await archivedCalendar(true);
  if (!calendar) throw new Error('Cần đồng bộ trận đã kết thúc trước khi chạy demo theo giờ.');
  const hhmm = process.env.FAN_ARCHIVE_TIME ?? '22:00';
  const speed = Number(process.env.FAN_ARCHIVE_SPEED ?? '30');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm) || !Number.isInteger(speed) || speed < 1 || speed > 60) {
    throw new Error('Dùng giờ HH:mm và tốc độ nguyên từ 1 đến 60.');
  }
  const day = new Date(Date.parse(calendar.anchorAt) + zoneOffset).toISOString().slice(0, 10);
  const start = Date.parse(`${day}T${hhmm}:00+07:00`);
  const dayStart = Date.parse(`${day}T00:00:00+07:00`);
  const ids = await query<{ id: number }>(
    `SELECT f.id FROM current_fixtures f JOIN competitions c ON c.id = f.competition_id
     WHERE f.provider = $3 AND c.supported AND f.status_code = 'FT'
       AND f.kickoff_at >= $1 AND f.kickoff_at < $2 AND f.has_detail
     ORDER BY f.kickoff_at, f.id`,
    [new Date(dayStart), new Date(dayStart + 24 * 60 * minute), currentProvider()],
  );
  for (const { id } of ids) {
    const original = await fixtureDetail(id);
    if (!original?.events.items.length || original.events.items.some((e) => e.minute < 0 || e.minute > 90 ||
      ((e.extraMinute ?? 0) > 0 && e.minute !== 45 && e.minute !== 90))) continue;
    const kickoff = Date.parse(original.fixture.kickoffAt);
    const extraAt = (at: number) => Math.max(0, ...original.events.items.filter((e) => e.minute === at).map((e) => e.extraMinute ?? 0));
    const half = kickoff + (45 + extraAt(45)) * minute;
    const secondHalf = half + halfBreak;
    const finish = secondHalf + (45 + extraAt(90)) * minute;
    const events = original.events.items.map((event) => ({
      event, at: (event.minute <= 45 ? kickoff : secondHalf - 45 * minute) + (event.minute + (event.extraMinute ?? 0)) * minute,
    })).sort((a, b) => a.at - b.at);
    const final = tally(original.events.items);
    const first = tally(events.filter((e) => e.at <= half).map((e) => e.event));
    const { score } = original.fixture;
    const runningScore = final[0] === score.home && final[1] === score.away &&
      (score.htHome == null || score.htAway == null || (first[0] === score.htHome && first[1] === score.htAway));
    const snapshots = (await query<{ payload: NFixtureDetail }>(
      `SELECT payload FROM match_snapshots WHERE fixture_id = $1
       AND payload->'fixture'->>'statusCode' IN ('1H', 'HT', '2H') ORDER BY version`,
      [id],
    )).map((x) => x.payload);
    matches.set(id, { original, kickoff, half, secondHalf, finish, events, snapshots, runningScore, version: original.dataVersion + 1 });
  }
  if (!matches.size) throw new Error(`Ngày ${day} chưa có trận thật đã đồng bộ diễn biến.`);
  if ([...matches.values()].every((match) => match.finish <= start)) {
    log.warn('archive-demo', 'Mốc đã chọn nằm sau tất cả trận có diễn biến. Hãy khởi động lại với giờ sớm hơn.');
  }
  clock = { start, realStart: Date.now(), speed, season: calendar.seasonLabel };
  previousTime = start - 1;
  timer = setInterval(() => { void tick().catch((error) => log.error('archive-demo', 'Lỗi cập nhật', error)); }, 500);
  log.info('archive-demo', `${day} ${hhmm} ICT ×${speed} · ${matches.size} trận có timeline`);
}

export function stopArchiveDemo() {
  if (timer) clearInterval(timer);
  timer = undefined;
  clock = undefined;
  matches.clear();
}
