/**
 * Mô hình chuẩn hóa giữa các nguồn dữ liệu bóng đá.
 * Mọi nhà cung cấp đều trả về đúng các kiểu này,
 * nên phần đồng bộ, đối chiếu và thông báo không phụ thuộc vào nguồn.
 *
 * Quy ước BR02: `null` = nguồn không cung cấp / chưa có dữ liệu; KHÔNG thay bằng 0.
 */

// Namespace dữ liệu thật trong PostgreSQL được giữ để bảo toàn các khóa ngoại đã có.
export type ProviderName = 'replay' | 'pitchapi';
export const PITCHAPI_DETAIL_VERSION = 1;
export type StatusGroup = 'scheduled' | 'live' | 'finished' | 'postponed' | 'cancelled';
export type NotificationType = 'pre_match' | 'kickoff' | 'goal' | 'red_card' | 'full_time';

/** Các chỉ số FR07 + xG (chỉ hiển thị khi nguồn hỗ trợ — FR10). */
export const BASIC_STAT_KEYS = [
  'possession',
  'total_shots',
  'shots_on_target',
  'corners',
  'fouls',
  'yellow_cards',
  'red_cards',
] as const;
export const ADVANCED_STAT_KEYS = ['expected_goals'] as const;
export type StatKey = (typeof BASIC_STAT_KEYS)[number] | (typeof ADVANCED_STAT_KEYS)[number];

export interface NSeason {
  year: number;
  label: string;
  startDate: string | null;
  endDate: string | null;
  current: boolean;
}

export interface NCompetition {
  providerId: string;
  name: string;
  country: string | null;
  type: 'league' | 'cup';
  logoUrl: string | null;
  hasStandings: boolean;
  seasons: NSeason[];
}

export interface NTeam {
  providerId: string;
  name: string;
  shortName: string | null;
  country: string | null;
  founded: number | null;
  venueName: string | null;
  venueCity: string | null;
  logoUrl: string | null;
}

export interface NPlayer {
  providerId: string;
  name: string;
  position: string | null;
  number: number | null;
  nationality: string | null;
  age: number | null;
  photoUrl?: string | null;
}

export interface NFixture {
  providerId: string;
  competitionProviderId: string;
  seasonYear: number;
  round: string | null;
  kickoffAt: string; // ISO 8601, UTC
  statusCode: string;
  elapsed: number | null;
  elapsedExtra: number | null;
  home: NTeam;
  away: NTeam;
  homeGoals: number | null;
  awayGoals: number | null;
  htHome: number | null;
  htAway: number | null;
  ftHome: number | null;
  ftAway: number | null;
  venueName: string | null;
  venueCity: string | null;
  referee: string | null;
  bsdLink?: { id: string; homeId: string; awayId: string; replacesId?: string };
}

export type EventType = 'GOAL' | 'CARD' | 'SUBST' | 'VAR';

/**
 * detail chuẩn hóa:
 *  GOAL : NORMAL_GOAL | PENALTY_GOAL | OWN_GOAL | MISSED_PENALTY
 *  CARD : YELLOW | RED | SECOND_YELLOW
 *  SUBST: SUBST_IN_OUT (player = vào sân, assist = rời sân) | SUBSTITUTION (nguồn không nêu chiều)
 *  VAR  : VAR_CHECK | VAR_GOAL_CANCELLED | VAR_GOAL_CONFIRMED | VAR_PENALTY_CONFIRMED |
 *         VAR_PENALTY_CANCELLED | VAR_CARD_CHANGED | VAR_OTHER
 */
export interface NEvent {
  providerEventId: string | null;
  type: EventType;
  detail: string;
  detailRaw: string | null;
  comment: string | null;
  minute: number;
  extraMinute: number | null;
  teamProviderId: string;
  playerProviderId: string | null;
  playerName: string | null;
  assistName: string | null;
}

export interface NStat {
  key: StatKey;
  home: number | null;
  away: number | null;
}

export interface NLineupPlayer {
  providerId: string | null;
  name: string;
  number: number | null;
  position: string | null;
  grid?: string | null;
  photoUrl?: string | null;
}

export interface NLineup {
  teamProviderId: string;
  formation: string | null;
  coach: string | null;
  startXI: NLineupPlayer[];
  substitutes: NLineupPlayer[];
}

export interface NFixtureAbsence {
  teamProviderId: string;
  playerProviderId: string | null;
  name: string;
  reason: string | null;
  questionable: boolean;
  number?: number | null;
  position?: string | null;
  photoUrl?: string | null;
}

/** FR09: thống kê cầu thủ trong trận. rating = null khi nguồn không chấm điểm (không phải 0 — BR02). */
export interface NPlayerMatchStat {
  teamProviderId: string;
  playerProviderId: string | null;
  name: string;
  number: number | null;
  position: string | null;
  substitute: boolean | null;
  minutes: number | null;
  rating: number | null;
  goals: number | null;
  assists: number | null;
  shotsTotal: number | null;
  shotsOn: number | null;
  passesTotal: number | null;
  passesKey: number | null;
  tackles: number | null;
  saves: number | null;
  yellow: number | null;
  red: number | null;
  photoUrl?: string | null;
}

/**
 * P2 — FR19: một cú sút có tọa độ. Tọa độ chuẩn hóa 0–100: x tính từ khung thành của đội sút (0)
 * tới khung thành đối phương (100), y theo chiều ngang sân. Chỉ có khi nguồn cung cấp tọa độ thật,
 * hoặc dữ liệu mẫu ở chế độ demo (bắt buộc gắn nhãn).
 */
export interface NShot {
  teamProviderId: string;
  playerProviderId: string | null;
  playerName: string | null;
  minute: number;
  extraMinute: number | null;
  x: number;
  y: number;
  outcome: 'goal' | 'saved' | 'blocked' | 'off_target';
  situation: 'open_play' | 'penalty' | 'set_piece';
}

/** P2 — FR19: heatmap của một cầu thủ dưới dạng lưới đếm số lần chạm bóng (hướng tấn công trái → phải). */
export interface NPlayerHeatmap {
  teamProviderId: string;
  playerProviderId: string | null;
  playerName: string;
  cols: number;
  rows: number;
  cells: number[][];
}

export interface NFixtureDetail {
  fixture: NFixture;
  /** null = nguồn không cung cấp diễn biến cho trận này */
  events: NEvent[] | null;
  stats: NStat[] | null;
  lineups: NLineup[] | null;
  /** null = nguồn không cung cấp thống kê cầu thủ */
  players?: NPlayerMatchStat[] | null;
  /** null/không có = nguồn không cung cấp tọa độ cú sút (FR19 không hiển thị bản đồ) */
  shots?: NShot[] | null;
  heatmaps?: NPlayerHeatmap[] | null;
  /** Dữ liệu nguồn phụ có thể cập nhật điểm số mà không thay thế timeline. */
  source?: 'pitchapi' | 'bsd';
  ratingSource?: string;
  coordinatesSource?: string;
  formatVersion?: number;
}

/** FR13: dự đoán do nguồn cung cấp (chỉ hiển thị phần trăm khi nguồn có endpoint dự đoán rõ ràng). */
export interface NSourcePrediction {
  percentHome: number | null;
  percentDraw: number | null;
  percentAway: number | null;
  advice: string | null;
  winnerName: string | null;
  winnerComment: string | null;
}

export interface NStandingRow {
  team: NTeam;
  group: string;
  rank: number;
  points: number;
  played: number;
  win: number;
  draw: number;
  lose: number;
  goalsFor: number;
  goalsAgainst: number;
  form: string | null;
  live?: boolean;
}

export interface NSeasonLeader {
  category: 'goals' | 'assists';
  rank: number;
  player: NPlayer;
  team: NTeam;
  value: number;
  matches: number;
}

export interface NMeeting {
  sourceId: string | null;
  kickoffAt: string;
  homeIsCurrentHome: boolean;
  homeGoals: number;
  awayGoals: number;
}

export interface FootballProvider {
  readonly name: ProviderName;
  readonly quotaRemaining?: number | null;
  /** Loại thông báo mà nguồn có dữ liệu để hỗ trợ (FR03: chỉ hiển thị tùy chọn nguồn hỗ trợ). */
  supportedNotificationTypes(): NotificationType[];
  listCompetitions(): Promise<NCompetition[]>;
  listFixtures(competitionProviderId: string, seasonYear: number): Promise<NFixture[]>;
  /** Thông tin cơ bản của các đội trong mùa giải (sân, năm thành lập…) */
  listTeams(competitionProviderId: string, seasonYear: number): Promise<NTeam[]>;
  /** Lấy chi tiết nhiều trận trong một lần gọi nếu nguồn cho phép (tiết kiệm hạn mức). */
  getFixtureDetails(providerIds: string[]): Promise<NFixtureDetail[]>;
  getFixtureAbsences?(fixtureProviderId: string): Promise<NFixtureAbsence[] | null>;
  getPlayerProfile?(playerProviderId: string): Promise<Pick<NPlayer, 'number' | 'position' | 'nationality'> & { photoUrl: string | null } | null>;
  /** null = thể thức hoặc nguồn không hỗ trợ bảng xếp hạng */
  getStandings(competitionProviderId: string, seasonYear: number): Promise<NStandingRow[] | null>;
  getSeasonLeaders?(competitionProviderId: string, seasonYear: number, teamProviderId?: string): Promise<NSeasonLeader[] | null>;
  getSquad(teamProviderId: string): Promise<NPlayer[] | null>;
  /** Tên nguồn của điểm đánh giá cầu thủ, ghi rõ trên giao diện (FR09). */
  readonly ratingSourceLabel: string;
  /** null = nguồn không có endpoint dự đoán cho trận này (FR13). */
  getPrediction(fixtureProviderId: string): Promise<NSourcePrediction | null>;
  readonly supportsPredictions: boolean;
  readonly predictionSourceLabel?: string;
  /**
   * P2 (FR19/FR20): nhãn nguồn của dữ liệu tọa độ. Không khai báo / null = nguồn không có tọa độ
   * → ứng dụng báo trạng thái theo khả năng của nguồn.
   */
  readonly coordinatesLabel?: string | null;
}

export class QuotaExceededError extends Error {
  constructor(message = 'Đã hết hạn mức gọi API của nhà cung cấp') {
    super(message);
  }
}

export class ProviderError extends Error {}

export const STATUS_GROUPS: Record<string, StatusGroup> = {
  TBD: 'scheduled',
  NS: 'scheduled',
  '1H': 'live',
  HT: 'live',
  '2H': 'live',
  ET: 'live',
  BT: 'live',
  P: 'live',
  SUSP: 'live',
  INT: 'live',
  LIVE: 'live',
  FT: 'finished',
  AET: 'finished',
  PEN: 'finished',
  AWD: 'finished',
  WO: 'finished',
  PST: 'postponed',
  CANC: 'cancelled',
  ABD: 'cancelled',
};

export function statusGroupOf(code: string): StatusGroup {
  return STATUS_GROUPS[code] ?? 'scheduled';
}
