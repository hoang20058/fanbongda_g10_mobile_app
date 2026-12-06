import { migrate, pool, query, queryOne } from '../src/db/pool.js';
import { hashPassword } from '../src/auth/auth.js';
import { clearIdCaches, upsertCompetition } from '../src/sync/fixtureSync.js';
import { providerHealth } from '../src/sync/health.js';
import type { FootballProvider, NCompetition, NEvent, NFixture, NFixtureDetail, NotificationType, NPlayer, NSourcePrediction, NStandingRow, NTeam } from '../src/providers/types.js';

export async function resetDb() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  clearIdCaches();
  providerHealth.reset();
  await migrate();
}

export async function createUser(email: string) {
  const u = await queryOne<{ id: number }>(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id`,
    [email, await hashPassword('123456'), email.split('@')[0]],
  );
  return u!.id;
}

export async function follow(userId: number, type: 'team' | 'competition' | 'player', targetId: number) {
  await query(`INSERT INTO follows (user_id, target_type, target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [userId, type, targetId]);
}

export async function notificationsOf(userId: number) {
  return query<{ type: string; title: string; body: string; status: string; dedupe_key: string }>(
    'SELECT type, title, body, status, dedupe_key FROM notifications WHERE user_id = $1 ORDER BY id',
    [userId],
  );
}

export const HOME: NTeam = { providerId: 'T-H', name: 'Đội Nhà', shortName: 'NHA', country: 'VN', founded: null, venueName: 'Sân A', venueCity: 'Hà Nội', logoUrl: null };
export const AWAY: NTeam = { providerId: 'T-A', name: 'Đội Khách', shortName: 'KHA', country: 'VN', founded: null, venueName: 'Sân B', venueCity: 'Huế', logoUrl: null };

export const COMP: NCompetition = {
  providerId: 'C1',
  name: 'Giải Kiểm Thử',
  country: 'VN',
  type: 'league',
  logoUrl: null,
  hasStandings: true,
  seasons: [{ year: 2026, label: '2026', startDate: null, endDate: null, current: true }],
};

export function fixture(over: Partial<NFixture> = {}): NFixture {
  return {
    providerId: 'F1',
    competitionProviderId: 'C1',
    seasonYear: 2026,
    round: 'Regular Season - 1',
    kickoffAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    statusCode: '1H',
    elapsed: 20,
    elapsedExtra: null,
    home: HOME,
    away: AWAY,
    homeGoals: 0,
    awayGoals: 0,
    htHome: null,
    htAway: null,
    ftHome: null,
    ftAway: null,
    venueName: 'Sân A',
    venueCity: 'Hà Nội',
    referee: null,
    ...over,
  };
}

export function goal(over: Partial<NEvent> = {}): NEvent {
  return {
    providerEventId: null,
    type: 'GOAL',
    detail: 'NORMAL_GOAL',
    detailRaw: 'Normal Goal',
    comment: null,
    minute: 12,
    extraMinute: null,
    teamProviderId: HOME.providerId,
    playerProviderId: null,
    playerName: 'Cầu Thủ A',
    assistName: null,
    ...over,
  };
}

export function detail(f: NFixture, events: NEvent[] | null, stats: NFixtureDetail['stats'] = null): NFixtureDetail {
  return { fixture: f, events, stats, lineups: null };
}

export async function setupCompetition() {
  const c = await upsertCompetition('replay', COMP);
  return { competitionId: c.competitionId, seasonId: c.seasonIds.get(2026)! };
}

/** Nguồn giả cho test: trả về đúng dữ liệu được gán, có thể giả lập hết hạn mức. */
export class FakeProvider implements FootballProvider {
  readonly name = 'replay' as const;
  readonly ratingSourceLabel = 'Nguồn kiểm thử';
  supportsPredictions = false;
  prediction: NSourcePrediction | null = null;
  predictionCalls = 0;
  fixtures: NFixture[] = [];
  details = new Map<string, NFixtureDetail>();
  error: Error | null = null;
  supportedNotificationTypes(): NotificationType[] {
    return ['pre_match', 'kickoff', 'goal', 'red_card', 'full_time'];
  }
  private check() {
    if (this.error) throw this.error;
  }
  async listCompetitions() {
    this.check();
    return [COMP];
  }
  async listTeams() {
    this.check();
    return [HOME, AWAY];
  }
  async listFixtures() {
    this.check();
    return this.fixtures;
  }
  async getFixtureDetails(ids: string[]) {
    this.check();
    return ids.map((id) => this.details.get(id)).filter((d): d is NFixtureDetail => !!d);
  }
  async getStandings(): Promise<NStandingRow[] | null> {
    this.check();
    return null;
  }
  async getSquad(): Promise<NPlayer[] | null> {
    this.check();
    return null;
  }
  async getPrediction(): Promise<NSourcePrediction | null> {
    this.check();
    this.predictionCalls++;
    return this.prediction;
  }
}
