package vn.btl.fanbongda.data

import kotlinx.serialization.Serializable

/*
 * Mô hình dữ liệu trao đổi với backend (JSON).
 * Quy ước BR02: giá trị null = "Chưa có dữ liệu", KHÔNG được hiển thị thành 0.
 */

// ---------------------------------------------------------------- chung
@Serializable
data class TeamRef(
    val id: Long,
    val name: String,
    val shortName: String? = null,
    val logoUrl: String? = null,
    val country: String? = null,
)

@Serializable
data class CompetitionRef(
    val id: Long,
    val name: String,
    val country: String? = null,
    val logoUrl: String? = null,
    val type: String = "league",
)

@Serializable
data class FixtureStatus(
    val code: String,
    val group: String,
    val elapsed: Int? = null,
    val extra: Int? = null,
) {
    val isLive get() = group == "live"
    val isFinished get() = group == "finished"
    val isScheduled get() = group == "scheduled"
}

@Serializable
data class Score(
    val home: Int? = null,
    val away: Int? = null,
    val htHome: Int? = null,
    val htAway: Int? = null,
    val ftHome: Int? = null,
    val ftAway: Int? = null,
)

@Serializable
data class FixtureSummary(
    val id: Long,
    val competition: CompetitionRef,
    val round: String? = null,
    val kickoffAt: String,
    val status: FixtureStatus,
    val home: TeamRef,
    val away: TeamRef,
    val score: Score,
    val version: Int = 0,
    val syncedAt: String? = null,
)

@Serializable
data class FixtureGroup(val competition: CompetitionRef, val fixtures: List<FixtureSummary>)

@Serializable
data class FixtureListResponse(val groups: List<FixtureGroup>, val total: Int = 0, val generatedAt: String? = null)

@Serializable
data class Meta(
    val dataMode: String,
    val dataModeLabel: String,
    val isSimulated: Boolean = false,
    val supportedNotificationTypes: List<String> = emptyList(),
    val aiConfigured: Boolean = false,
    val pushConfigured: Boolean = false,
    val serverTime: String? = null,
    val archivedCalendar: ArchivedCalendar? = null,
    val archiveDemo: ArchiveDemoClock? = null,
)

@Serializable
data class ArchiveDemoClock(val now: String, val speed: Int, val season: String)

@Serializable
data class ArchivedCalendar(
    val anchorAt: String,
    val seasonLabel: String,
    val competitionName: String,
)

// ---------------------------------------------------------------- chi tiết trận
@Serializable
data class Venue(val name: String? = null, val city: String? = null)

@Serializable
data class FixtureFull(
    val id: Long,
    val competition: CompetitionRef,
    val round: String? = null,
    val kickoffAt: String,
    val status: FixtureStatus,
    val home: TeamRef,
    val away: TeamRef,
    val score: Score,
    val version: Int = 0,
    val syncedAt: String? = null,
    val venue: Venue = Venue(),
    val referee: String? = null,
    val season: String? = null,
) {
    fun toSummary() = FixtureSummary(id, competition, round, kickoffAt, status, home, away, score, version, syncedAt)
}

@Serializable
data class MatchEvent(
    val id: Long,
    val type: String,
    val detail: String,
    val detailRaw: String? = null,
    val comment: String? = null,
    val minute: Int,
    val extraMinute: Int? = null,
    val side: String? = null,
    val teamId: Long? = null,
    val playerName: String? = null,
    val assistName: String? = null,
    val status: String = "active",
) {
    val isCancelled get() = status == "cancelled"
}

@Serializable
data class EventsBlock(val available: Boolean = false, val items: List<MatchEvent> = emptyList())

@Serializable
data class StatItem(val key: String, val home: Double? = null, val away: Double? = null)

@Serializable
data class StatsBlock(val available: Boolean = false, val items: List<StatItem> = emptyList())

@Serializable
data class LineupPlayer(
    val name: String,
    val number: Int? = null,
    val position: String? = null,
    val playerId: Long? = null,
    val playerKey: String = "",
    val grid: String? = null,
    val photoUrl: String? = null,
)

@Serializable
data class Lineup(
    val formation: String? = null,
    val coach: String? = null,
    val startXI: List<LineupPlayer> = emptyList(),
    val substitutes: List<LineupPlayer> = emptyList(),
)

@Serializable
data class LineupsBlock(val available: Boolean = false, val home: Lineup? = null, val away: Lineup? = null)

@Serializable
data class FixtureDetail(
    val fixture: FixtureFull,
    val events: EventsBlock = EventsBlock(),
    val stats: StatsBlock = StatsBlock(),
    val lineups: LineupsBlock = LineupsBlock(),
    val dataVersion: Int = 0,
    val syncedAt: String? = null,
    val changedAt: String? = null,
    val stale: Boolean = false,
    val staleReason: String? = null,
    val provider: String? = null,
)

// ---------------------------------------------------------------- đối đầu & phong độ (FR07)
@Serializable
data class H2HBlock(
    val matches: List<FixtureSummary> = emptyList(),
    val meetings: List<H2HMeeting> = emptyList(),
    val source: String? = null,
    val sampleSize: Int = 0,
    val homeWins: Int = 0,
    val draws: Int = 0,
    val awayWins: Int = 0,
    val scope: String = "",
)

@Serializable
data class H2HMeeting(
    val key: String, val fixtureId: Long? = null, val kickoffAt: String,
    val home: TeamRef, val away: TeamRef, val homeGoals: Int, val awayGoals: Int,
    val competitionName: String? = null,
)

@Serializable
data class FormMatch(val fixture: FixtureSummary, val result: String)

@Serializable
data class TeamForm(
    val teamId: Long,
    val matches: List<FormMatch> = emptyList(),
    val sampleSize: Int = 0,
    val wins: Int = 0,
    val draws: Int = 0,
    val losses: Int = 0,
    val winRate: Int? = null,
    val scope: String = "",
)

@Serializable
data class FormPair(val home: TeamForm, val away: TeamForm)

@Serializable
data class H2HResponse(val headToHead: H2HBlock, val form: FormPair)

// ---------------------------------------------------------------- phân tích (FR11)
@Serializable
data class AnalysisItem(
    val kind: String,
    val checkpoint: Int = 0,
    val source: String,
    val content: String,
    val model: String? = null,
    val dataVersion: Int = 0,
    val dataUpdatedAt: String? = null,
    val createdAt: String? = null,
    val aiFallbackReason: String? = null,
)

@Serializable
data class AnalysisResponse(
    val items: List<AnalysisItem> = emptyList(),
    val aiConfigured: Boolean = false,
    val pendingReason: String? = null,
)

// ---------------------------------------------------------------- giải đấu, đội bóng (FR08)
@Serializable
data class SeasonInfo(
    val id: Long,
    val label: String,
    val year: Int,
    val startDate: String? = null,
    val endDate: String? = null,
)

@Serializable
data class CompetitionInfo(
    val id: Long,
    val name: String,
    val country: String? = null,
    val type: String = "league",
    val logoUrl: String? = null,
    val hasStandings: Boolean = true,
    val supported: Boolean = true,
    val season: SeasonInfo? = null,
) {
    fun toRef() = CompetitionRef(id, name, country, logoUrl, type)
}

@Serializable
data class CompetitionsResponse(val items: List<CompetitionInfo> = emptyList())

@Serializable
data class CompetitionDetailResponse(
    val competition: CompetitionInfo,
    val teams: List<TeamRef> = emptyList(),
    val seasons: List<SeasonInfo> = emptyList(),
)

@Serializable
data class RoundGroup(val round: String? = null, val fixtures: List<FixtureSummary> = emptyList())

@Serializable
data class CompetitionFixturesResponse(val season: SeasonInfo? = null, val rounds: List<RoundGroup> = emptyList())

@Serializable
data class StandingRow(
    val rank: Int,
    val team: TeamRef,
    val played: Int,
    val win: Int,
    val draw: Int,
    val lose: Int,
    val goalsFor: Int,
    val goalsAgainst: Int,
    val goalDiff: Int,
    val points: Int,
    val form: String? = null,
    val live: Boolean = false,
)

@Serializable
data class StandingGroup(val name: String = "", val rows: List<StandingRow> = emptyList())

@Serializable
data class StandingsResponse(
    val available: Boolean = false,
    val reason: String? = null,
    val groups: List<StandingGroup> = emptyList(),
    val updatedAt: String? = null,
    val provisional: Boolean = false,
    val liveUpdates: Boolean = false,
)

@Serializable
data class TeamInfo(
    val id: Long,
    val name: String,
    val shortName: String? = null,
    val country: String? = null,
    val founded: Int? = null,
    val venue: Venue = Venue(),
    val logoUrl: String? = null,
) {
    fun toRef() = TeamRef(id, name, shortName, logoUrl, country)
}

@Serializable
data class SeasonStat(
    val competitionId: Long,
    val competitionName: String,
    val season: String? = null,
    val rank: Int,
    val played: Int,
    val win: Int,
    val draw: Int,
    val lose: Int,
    val goalsFor: Int,
    val goalsAgainst: Int,
    val points: Int,
    val provisional: Boolean = false,
)

@Serializable
data class Player(
    val id: Long,
    val name: String,
    val position: String? = null,
    val number: Int? = null,
    val nationality: String? = null,
    val age: Int? = null,
    val photoUrl: String? = null,
)

@Serializable
data class Squad(val available: Boolean = false, val players: List<Player> = emptyList())

@Serializable
data class StandoutPlayerRef(
    val id: Long? = null,
    val name: String,
    val number: Int? = null,
    val position: String? = null,
    val photoUrl: String? = null,
    val teamId: Long? = null,
    val teamName: String? = null,
)

/** "Cầu thủ nổi bật" của đội, tính từ thống kê cầu thủ các trận đã kết thúc. */
@Serializable
data class StandoutPlayer(
    val category: String,
    val label: String,
    val player: StandoutPlayerRef,
    val value: Double,
    val detail: String = "",
    val source: String? = null,
)

@Serializable
data class StandoutResponse(val items: List<StandoutPlayer> = emptyList(), val liveUpdates: Boolean = false)

@Serializable
data class TeamResponse(
    val team: TeamInfo,
    val competitions: List<CompetitionRef> = emptyList(),
    val seasonStats: List<SeasonStat> = emptyList(),
    val standout: List<StandoutPlayer> = emptyList(),
    val standoutScope: String = "",
    val squad: Squad = Squad(),
    val liveUpdates: Boolean = false,
)

@Serializable
data class TeamFixturesResponse(
    val upcoming: List<FixtureSummary> = emptyList(),
    val results: List<FixtureSummary> = emptyList(),
)

@Serializable
data class PlayerRef(
    val id: Long,
    val name: String,
    val position: String? = null,
    val number: Int? = null,
    val teamId: Long? = null,
    val teamName: String? = null,
    val photoUrl: String? = null,
)

@Serializable
data class SearchResponse(
    val query: String = "",
    val teams: List<TeamRef> = emptyList(),
    val competitions: List<CompetitionRef> = emptyList(),
    val players: List<PlayerRef> = emptyList(),
)

// ---------------------------------------------------------------- tài khoản (FR01–FR03)
@Serializable
data class User(
    val id: Long,
    val email: String,
    val displayName: String,
    val role: String = "user",
    val onboarded: Boolean = false,
    val createdAt: String? = null,
)

@Serializable
data class AuthResponse(val token: String, val user: User)

@Serializable
data class MeResponse(val user: User)

@Serializable
data class RegisterBody(val email: String, val password: String, val displayName: String)

@Serializable
data class LoginBody(val email: String, val password: String)

@Serializable
data class LogoutBody(val deviceToken: String? = null)

@Serializable
data class DeviceBody(val token: String, val platform: String = "android")

@Serializable
data class FollowsResponse(
    val teams: List<TeamRef> = emptyList(),
    val competitions: List<CompetitionRef> = emptyList(),
    val players: List<PlayerRef> = emptyList(),
)

@Serializable
data class FollowFixturesResponse(
    val live: List<FixtureSummary> = emptyList(),
    val upcoming: List<FixtureSummary> = emptyList(),
    val recent: List<FixtureSummary> = emptyList(),
    val archivedCalendar: ArchivedCalendar? = null,
)

@Serializable
data class NotificationPrefs(
    val enabled: Boolean = true,
    val preMatch: Boolean = true,
    val preMatchMinutes: Int = 15,
    val kickoff: Boolean = true,
    val goal: Boolean = true,
    val redCard: Boolean = true,
    val fullTime: Boolean = true,
    /** Notion mục 5: nhận thông báo tin tức về đội yêu thích (mặc định tắt) */
    val news: Boolean = false,
    val newsAvailable: Boolean = false,
    val supportedTypes: List<String> = emptyList(),
    val pushConfigured: Boolean = false,
)

/** Chỉ gửi các trường thay đổi (explicitNulls = false bỏ qua giá trị null). */
@Serializable
data class NotificationPrefsUpdate(
    val enabled: Boolean? = null,
    val preMatch: Boolean? = null,
    val preMatchMinutes: Int? = null,
    val kickoff: Boolean? = null,
    val goal: Boolean? = null,
    val redCard: Boolean? = null,
    val fullTime: Boolean? = null,
    val news: Boolean? = null,
)

/** Thông báo đến qua WebSocket hoặc FCM. */
data class IncomingNotification(
    val id: Long,
    val type: String,
    val title: String,
    val body: String,
    val fixtureId: Long?,
    /** Thông báo tin tức → mở bài viết */
    val articleId: Long? = null,
)

// ================================================================ P1

// ---------------- FR09: cầu thủ
@Serializable
data class PlayerStat(
    val playerId: Long? = null,
    val playerKey: String = "",
    val name: String,
    val number: Int? = null,
    val position: String? = null,
    val substitute: Boolean? = null,
    val minutes: Int? = null,
    /** null = nguồn không chấm điểm (không phải 0) */
    val rating: Double? = null,
    val ratingSource: String? = null,
    val goals: Int? = null,
    val assists: Int? = null,
    val shotsTotal: Int? = null,
    val shotsOn: Int? = null,
    val passesTotal: Int? = null,
    val passesKey: Int? = null,
    val tackles: Int? = null,
    val saves: Int? = null,
    val yellow: Int? = null,
    val red: Int? = null,
)

@Serializable
data class FixturePlayersResponse(
    val available: Boolean = false,
    val ratingsAvailable: Boolean = false,
    val ratingSource: String? = null,
    val home: List<PlayerStat> = emptyList(),
    val away: List<PlayerStat> = emptyList(),
    val previousHome: List<PreviousPlayerRating> = emptyList(),
    val previousAway: List<PreviousPlayerRating> = emptyList(),
)

@Serializable
data class PreviousPlayerRating(
    val playerKey: String,
    val rating: Double? = null,
    val ratingSource: String? = null,
    val kickoffAt: String,
)

@Serializable
data class PlayerAbsence(
    val playerKey: String,
    val name: String,
    val reason: String? = null,
    val questionable: Boolean = false,
    val playerId: Long? = null,
    val photoUrl: String? = null,
    val number: Int? = null,
    val position: String? = null,
)

@Serializable
data class FixtureAbsencesResponse(
    val available: Boolean = false,
    val home: List<PlayerAbsence> = emptyList(),
    val away: List<PlayerAbsence> = emptyList(),
)

@Serializable
data class PlayerInfo(
    val id: Long,
    val name: String,
    val position: String? = null,
    val number: Int? = null,
    val nationality: String? = null,
    val age: Int? = null,
    val team: TeamRef? = null,
    val photoUrl: String? = null,
) {
    fun toRef() = PlayerRef(id, name, position, number, team?.id, team?.name, photoUrl)
}

@Serializable
data class PlayerSeasonStat(
    val competitionId: Long,
    val competitionName: String,
    val season: String? = null,
    val appearances: Int = 0,
    val starts: Int = 0,
    val minutes: Int = 0,
    val goals: Int? = null,
    val assists: Int? = null,
    val yellow: Int? = null,
    val red: Int? = null,
    val avgRating: Double? = null,
    val ratedMatches: Int = 0,
    val ratingSource: String? = null,
)

@Serializable
data class PlayerMatch(val fixture: FixtureSummary, val stats: PlayerStat)

@Serializable
data class PlayerProfileResponse(
    val player: PlayerInfo,
    val season: List<PlayerSeasonStat> = emptyList(),
    val seasonScope: String = "",
    val matches: List<PlayerMatch> = emptyList(),
)

@Serializable
data class PlayerDossier(
    val player: PlayerInfo, val source: String? = null, val bio: PlayerBio? = null,
    val currentValueEur: Long? = null, val values: List<PlayerMarketValue> = emptyList(),
    val career: List<PlayerCareerSeason> = emptyList(), val transfers: List<PlayerTransfer> = emptyList(),
    val nationalRecord: PlayerNationalRecord? = null,
)

@Serializable
data class PlayerClub(val name: String, val logoUrl: String? = null)

@Serializable
data class PlayerBio(
    val positions: List<String> = emptyList(), val birthDate: String? = null,
    val heightCm: Int? = null, val weightKg: Int? = null, val preferredFoot: String? = null,
    val currentClub: PlayerClub? = null, val nationalClub: PlayerClub? = null, val contractUntil: String? = null,
    val availability: String? = null, val injuryReason: String? = null, val expectedReturn: String? = null,
)

@Serializable
data class PlayerCareerSeason(
    val seasonId: Long, val year: Int? = null, val competition: String? = null, val club: PlayerClub? = null,
    val matches: Int? = null, val minutes: Int? = null, val goals: Int? = null, val assists: Int? = null, val rating: Double? = null,
)

@Serializable
data class PlayerMarketValue(val date: String, val valueEur: Long)

@Serializable
data class PlayerTransfer(
    val id: Long, val date: String? = null, val from: PlayerClub? = null, val to: PlayerClub? = null,
    val feeEur: Long? = null, val feeDescription: String? = null,
)

@Serializable
data class PlayerNationalRecord(val caps: Int? = null, val goals: Int? = null, val lastAppearance: String? = null)

@Serializable
data class PlayerHistoryMatch(
    val id: String, val fixtureId: Long? = null, val kickoffAt: String? = null,
    val home: PlayerClub? = null, val away: PlayerClub? = null, val homeGoals: Int? = null, val awayGoals: Int? = null,
    val competition: String? = null, val minutes: Int? = null, val rating: Double? = null, val goals: Int? = null,
    val assists: Int? = null, val yellow: Int? = null, val red: Int? = null,
)

@Serializable
data class PlayerMatchHistory(val items: List<PlayerHistoryMatch> = emptyList(), val nextOffset: Int? = null, val source: String? = null)

// ---------------- FR12: hỏi đáp thống kê
@Serializable
data class QuestionBody(val question: String)

@Serializable
data class QaResponse(
    val question: String,
    val answer: String,
    val source: String,
    val insufficient: Boolean = false,
    val dataVersion: Int = 0,
    val dataUpdatedAt: String? = null,
    val suggestions: List<String> = emptyList(),
)

@Serializable
data class QaSuggestions(val suggestions: List<String> = emptyList())

// ---------------- FR13: nhận định trước trận
@Serializable
data class Insight(val content: String, val basis: List<String> = emptyList(), val source: String = "template")

@Serializable
data class Percent(val home: Double? = null, val draw: Double? = null, val away: Double? = null)

@Serializable
data class SourcePrediction(
    val available: Boolean = false,
    val reason: String? = null,
    val source: String? = null,
    val percent: Percent? = null,
    val advice: String? = null,
    val winnerName: String? = null,
    val winnerComment: String? = null,
    val fetchedAt: String? = null,
)

@Serializable
data class InsightResponse(val insight: Insight, val prediction: SourcePrediction = SourcePrediction(), val generatedAt: String? = null)

// ---------------- FR15: thảo luận và reaction
@Serializable
data class ChatUser(val id: Long, val displayName: String)

@Serializable
data class ChatMessage(
    val id: Long,
    val fixtureId: Long,
    val user: ChatUser,
    val content: String? = null,
    val hidden: Boolean = false,
    val createdAt: String,
)

@Serializable
data class ChatPage(val items: List<ChatMessage> = emptyList(), val hasMore: Boolean = false, val maxLength: Int = 300)

@Serializable
data class ChatPostBody(val content: String)

@Serializable
data class ReportBody(val reason: String, val note: String? = null)

@Serializable
data class ReactionsResponse(val allowed: List<String> = emptyList(), val totals: Map<String, Int> = emptyMap())

@Serializable
data class ReactionBody(val emoji: String)

// ---------------- FR16: dự đoán tỉ số
@Serializable
data class PointsRules(val exact: Int = 3, val outcome: Int = 1, val other: Int = 0)

@Serializable
data class PredictionResult(val home: Int, val away: Int, val version: Int = 0, val note: String? = null)

@Serializable
data class MyPrediction(
    val homeGoals: Int,
    val awayGoals: Int,
    val updatedAt: String? = null,
    val points: Int? = null,
    val scoredVersion: Int? = null,
    val recalculated: Boolean = false,
)

@Serializable
data class PredictionState(
    val open: Boolean = false,
    val lockReason: String? = null,
    val locksAt: String? = null,
    val serverTime: String? = null,
    val rules: PointsRules = PointsRules(),
    val result: PredictionResult? = null,
    val resultVoid: Boolean = false,
    val mine: MyPrediction? = null,
)

@Serializable
data class PredictionBody(val homeGoals: Int, val awayGoals: Int)

@Serializable
data class PredictionSaved(val homeGoals: Int, val awayGoals: Int, val updatedAt: String? = null)

// ---------------- FR17: bình chọn, điểm, huy hiệu
@Serializable
data class VoteCandidate(
    val playerKey: String,
    val name: String,
    val number: Int? = null,
    val teamId: Long,
    val side: String,
    val votes: Int = 0,
    val position: String? = null,
    val photoUrl: String? = null,
)

@Serializable
data class MyVote(val teamId: Long, val playerKey: String)

@Serializable
data class VotesResponse(
    val open: Boolean = false,
    val opensAt: String? = null,
    val closesAt: String? = null,
    val reason: String? = null,
    val candidates: List<VoteCandidate> = emptyList(),
    val totalVotes: Int = 0,
    val mine: MyVote? = null,
    val note: String = "",
)

@Serializable
data class VoteBody(val teamId: Long, val playerKey: String)

@Serializable
data class PredictionCounts(val total: Int = 0, val scored: Int = 0, val exact: Int = 0, val outcome: Int = 0)

@Serializable
data class BadgeInfo(
    val code: String,
    val name: String,
    val description: String = "",
    val threshold: Int = 0,
    val earned: Boolean = false,
    val awardedAt: String? = null,
    val progress: Int = 0,
)

@Serializable
data class FanStats(
    val points: Int = 0,
    val predictions: PredictionCounts = PredictionCounts(),
    val badges: List<BadgeInfo> = emptyList(),
    val rules: PointsRules = PointsRules(),
    val note: String = "",
)

/** Sự kiện phòng thảo luận nhận qua WebSocket. */
data class ChatEvent(val kind: String, val message: ChatMessage)

data class ReactionUpdate(val fixtureId: Long, val totals: Map<String, Int>)


// ================================================================ Ý tưởng Notion còn lại + P2

// ---------------- Notion mục 4: tin tức tổng hợp
@Serializable
data class NewsArticle(
    val id: Long,
    val title: String,
    val summary: String? = null,
    /** null với bản tin mô phỏng (đọc ngay trong ứng dụng) */
    val url: String? = null,
    val imageUrl: String? = null,
    val sourceName: String,
    val simulated: Boolean = false,
    val publishedAt: String,
    val fixtureId: Long? = null,
    val teams: List<TeamRef> = emptyList(),
)

@Serializable
data class NewsPage(
    val items: List<NewsArticle> = emptyList(),
    val hasMore: Boolean = false,
    val configured: Boolean = true,
    val simulated: Boolean = false,
    val sources: List<String> = emptyList(),
)

// ---------------- Notion mục 6: đánh giá trận của người hâm mộ
@Serializable
data class MatchReview(
    val id: Long,
    val user: ChatUser,
    val rating: Int,
    val comment: String? = null,
    val hidden: Boolean = false,
    val mine: Boolean = false,
    val createdAt: String,
    val updatedAt: String? = null,
)

@Serializable
data class ReviewSummary(
    val count: Int = 0,
    /** null = chưa có đánh giá (không hiển thị 0 — BR02) */
    val average: Double? = null,
    val distribution: Map<String, Int> = emptyMap(),
)

@Serializable
data class ReviewsResponse(
    val open: Boolean = false,
    /** open | not_started | in_progress | not_played */
    val reason: String = "not_started",
    val maxLength: Int = 280,
    val summary: ReviewSummary = ReviewSummary(),
    val mine: MatchReview? = null,
    val items: List<MatchReview> = emptyList(),
    val hasMore: Boolean = false,
)

@Serializable
data class ReviewBody(val rating: Int, val comment: String? = null)

// ---------------- P2 (FR19/FR20): sơ đồ cú sút, heatmap
/** Tọa độ 0–100: x từ khung thành đội sút (0) tới khung thành đối phương (100), y theo chiều ngang sân. */
@Serializable
data class PitchShot(
    val teamId: Long,
    val side: String,
    val playerName: String? = null,
    val minute: Int,
    val extraMinute: Int? = null,
    val x: Double,
    val y: Double,
    /** goal | saved | blocked | off_target */
    val outcome: String,
    /** open_play | penalty | set_piece */
    val situation: String = "open_play",
)

@Serializable
data class PlayerHeatmap(
    val teamId: Long,
    val side: String,
    val playerKey: String,
    val playerName: String,
    val cols: Int,
    val rows: Int,
    val cells: List<List<Int>> = emptyList(),
    val touches: Int = 0,
)

@Serializable
data class ShotTotals(val shots: Int = 0, val onTarget: Int = 0, val goals: Int = 0, val blocked: Int = 0, val offTarget: Int = 0)

@Serializable
data class PitchTotals(val home: ShotTotals = ShotTotals(), val away: ShotTotals = ShotTotals())

@Serializable
data class PitchResponse(
    val fixtureId: Long,
    val version: Int = 0,
    /** Nguồn dữ liệu nói chung có tọa độ hay không */
    val providerSupports: Boolean = false,
    /** Trận này có dữ liệu tọa độ */
    val available: Boolean = false,
    /** Dữ liệu mẫu ở chế độ demo — bắt buộc hiển thị nhãn */
    val isSample: Boolean = false,
    val sourceLabel: String? = null,
    val note: String = "",
    val home: TeamRef,
    val away: TeamRef,
    val totals: PitchTotals = PitchTotals(),
    val shots: List<PitchShot> = emptyList(),
    val heatmaps: List<PlayerHeatmap> = emptyList(),
)
