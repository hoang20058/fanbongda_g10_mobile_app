package vn.btl.fanbongda.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.Instant

/** Dữ liệu bóng đá (chỉ đọc) — khách không cần đăng nhập vẫn dùng được (mục 4). */
class FootballRepository(private val api: ApiService) {
    private val _meta = MutableStateFlow<Meta?>(null)
    val meta: StateFlow<Meta?> = _meta.asStateFlow()

    suspend fun loadMeta(): ApiResult<Meta> = safeCall { api.meta() }.also { if (it is ApiResult.Ok) _meta.value = it.data }

    suspend fun fixtures(from: Instant, to: Instant, status: String) = safeCall { api.fixtures(from.toString(), to.toString(), status) }
    suspend fun fixture(id: Long) = safeCall { api.fixture(id) }
    suspend fun fixtureStandings(id: Long) = safeCall { api.fixtureStandings(id) }
    suspend fun headToHead(id: Long) = safeCall { api.headToHead(id) }
    suspend fun analysis(id: Long) = safeCall { api.analysis(id) }
    suspend fun competitions() = safeCall { api.competitions() }
    suspend fun competition(id: Long, seasonId: Long? = null) = safeCall { api.competition(id, seasonId) }
    suspend fun competitionStandout(id: Long, seasonId: Long? = null) = safeCall { api.competitionStandout(id, seasonId) }
    suspend fun competitionFixtures(id: Long, seasonId: Long? = null) = safeCall { api.competitionFixtures(id, seasonId) }
    suspend fun standings(id: Long, seasonId: Long? = null) = safeCall { api.standings(id, seasonId) }
    suspend fun team(id: Long) = safeCall { api.team(id) }
    suspend fun teamFixtures(id: Long) = safeCall { api.teamFixtures(id) }
    suspend fun search(q: String) = safeCall { api.search(q) }

    // P1 (chỉ đọc — khách cũng xem được)
    suspend fun player(id: Long) = safeCall { api.player(id) }
    suspend fun playerDossier(id: Long) = safeCall { api.playerDossier(id) }
    suspend fun playerMatchHistory(id: Long, offset: Int, source: String?) = safeCall { api.playerMatchHistory(id, offset, source) }
    suspend fun fixturePlayers(id: Long) = safeCall { api.fixturePlayers(id) }
    suspend fun fixtureAbsences(id: Long) = safeCall { api.fixtureAbsences(id) }
    suspend fun questionSuggestions(id: Long) = safeCall { api.questionSuggestions(id) }
    suspend fun ask(id: Long, question: String) = safeCall { api.ask(id, QuestionBody(question.trim())) }
    suspend fun insight(id: Long) = safeCall { api.insight(id) }
    suspend fun chat(id: Long, before: Long?) = safeCall { api.chat(id, before) }
    suspend fun reactions(id: Long) = safeCall { api.reactions(id) }
    suspend fun prediction(id: Long) = safeCall { api.prediction(id) }
    suspend fun votes(id: Long) = safeCall { api.votes(id) }

    // Ý tưởng Notion còn lại + P2 (chỉ đọc)
    suspend fun news(teamId: Long?, before: Long?) = safeCall { api.news(teamId, before) }
    suspend fun article(id: Long) = safeCall { api.article(id) }
    suspend fun reviews(id: Long, before: Long?) = safeCall { api.reviews(id, before) }
    suspend fun pitch(id: Long) = safeCall { api.pitch(id) }
}

enum class FollowType(val api: String) { TEAM("team"), COMPETITION("competition"), PLAYER("player") }

/** Tài khoản, yêu thích và cấu hình thông báo — đồng bộ theo tài khoản (FR01–FR03). */
class AccountRepository(
    private val api: ApiService,
    private val sessionStore: SessionStore,
) {
    val session: StateFlow<Session?> = sessionStore.session

    private val _follows = MutableStateFlow(FollowsResponse())
    val follows: StateFlow<FollowsResponse> = _follows.asStateFlow()

    /** Được gọi sau khi đăng nhập / đăng xuất (kết nối lại WebSocket, đăng ký push). */
    var onSessionChanged: (suspend (Session?) -> Unit)? = null

    /** Token FCM hiện tại của thiết bị (nếu có) — gửi kèm khi đăng xuất để backend gỡ. */
    @Volatile
    var deviceToken: String? = null

    val isLoggedIn get() = session.value != null

    suspend fun login(email: String, password: String): ApiResult<User> =
        when (val r = safeCall { api.login(LoginBody(email.trim(), password)) }) {
            is ApiResult.Ok -> {
                afterAuth(r.data)
                ApiResult.Ok(r.data.user)
            }
            is ApiResult.Err -> r
        }

    suspend fun register(email: String, password: String, displayName: String): ApiResult<User> =
        when (val r = safeCall { api.register(RegisterBody(email.trim(), password, displayName.trim())) }) {
            is ApiResult.Ok -> {
                afterAuth(r.data)
                ApiResult.Ok(r.data.user)
            }
            is ApiResult.Err -> r
        }

    private suspend fun afterAuth(res: AuthResponse) {
        sessionStore.save(res.token, res.user)
        refreshFollows()
        onSessionChanged?.invoke(sessionStore.session.value)
    }

    suspend fun logout() {
        if (isLoggedIn) safeCall { api.logout(LogoutBody(deviceToken)).orThrow() }
        sessionStore.clear()
        _follows.value = FollowsResponse()
        onSessionChanged?.invoke(null)
    }

    /** Kiểm tra phiên khi mở ứng dụng; token hết hạn → đăng xuất cục bộ. */
    suspend fun validateSession() {
        if (!isLoggedIn) return
        when (val r = safeCall { api.me() }) {
            is ApiResult.Ok -> {
                sessionStore.updateUser(r.data.user)
                refreshFollows()
            }
            is ApiResult.Err -> if (r.code == 401) logout()
        }
    }

    suspend fun markOnboarded() {
        safeCall { api.markOnboarded().orThrow() }
        session.value?.user?.let { sessionStore.updateUser(it.copy(onboarded = true)) }
    }

    suspend fun refreshFollows(): ApiResult<FollowsResponse> {
        if (!isLoggedIn) return ApiResult.Ok(FollowsResponse())
        val r = safeCall { api.follows() }
        if (r is ApiResult.Ok) _follows.value = r.data
        return r
    }

    fun isFollowing(type: FollowType, id: Long): Boolean = when (type) {
        FollowType.TEAM -> follows.value.teams.any { it.id == id }
        FollowType.COMPETITION -> follows.value.competitions.any { it.id == id }
        FollowType.PLAYER -> follows.value.players.any { it.id == id }
    }

    suspend fun setFollowPlayer(p: PlayerRef, follow: Boolean): ApiResult<Unit> {
        val before = _follows.value
        _follows.value = before.copy(players = if (follow) (before.players.filterNot { it.id == p.id } + p) else before.players.filterNot { it.id == p.id })
        val r = safeCall { (if (follow) api.follow("player", p.id) else api.unfollow("player", p.id)).orThrow() }
        if (r is ApiResult.Err) _follows.value = before
        return r
    }

    // P1 — thao tác cần đăng nhập
    suspend fun postChat(fixtureId: Long, content: String) = safeCall { api.postChat(fixtureId, ChatPostBody(content)) }
    suspend fun reportMessage(messageId: Long, reason: String) = safeCall { api.reportMessage(messageId, ReportBody(reason)).orThrow() }
    suspend fun react(fixtureId: Long, emoji: String) = safeCall { api.react(fixtureId, ReactionBody(emoji)).orThrow() }
    suspend fun savePrediction(fixtureId: Long, home: Int, away: Int) = safeCall { api.savePrediction(fixtureId, PredictionBody(home, away)) }
    suspend fun vote(fixtureId: Long, c: VoteCandidate) = safeCall { api.vote(fixtureId, VoteBody(c.teamId, c.playerKey)) }
    suspend fun fanStats() = safeCall { api.fanStats() }

    // Notion mục 4, 6 — cần đăng nhập
    suspend fun myNews(before: Long?) = safeCall { api.myNews(before) }
    suspend fun saveReview(fixtureId: Long, rating: Int, comment: String?) =
        safeCall { api.saveReview(fixtureId, ReviewBody(rating, comment?.trim()?.takeIf { it.isNotEmpty() })) }
    suspend fun deleteReview(fixtureId: Long) = safeCall { api.deleteReview(fixtureId).orThrow() }
    suspend fun reportReview(reviewId: Long, reason: String) = safeCall { api.reportReview(reviewId, ReportBody(reason)).orThrow() }

    /** Cập nhật lạc quan rồi gọi API; lỗi thì hoàn tác. */
    suspend fun setFollowTeam(team: TeamRef, follow: Boolean): ApiResult<Unit> {
        val before = _follows.value
        _follows.value = before.copy(teams = if (follow) (before.teams.filterNot { it.id == team.id } + team) else before.teams.filterNot { it.id == team.id })
        val r = safeCall { (if (follow) api.follow("team", team.id) else api.unfollow("team", team.id)).orThrow() }
        if (r is ApiResult.Err) _follows.value = before
        return r
    }

    suspend fun setFollowCompetition(c: CompetitionRef, follow: Boolean): ApiResult<Unit> {
        val before = _follows.value
        _follows.value = before.copy(
            competitions = if (follow) (before.competitions.filterNot { it.id == c.id } + c) else before.competitions.filterNot { it.id == c.id },
        )
        val r = safeCall { (if (follow) api.follow("competition", c.id) else api.unfollow("competition", c.id)).orThrow() }
        if (r is ApiResult.Err) _follows.value = before
        return r
    }

    suspend fun followFixtures() = safeCall { api.followFixtures() }
    suspend fun notificationPrefs() = safeCall { api.notificationPrefs() }
    suspend fun updateNotificationPrefs(update: NotificationPrefsUpdate) = safeCall { api.updateNotificationPrefs(update) }

    suspend fun registerDevice(token: String) {
        deviceToken = token
        if (isLoggedIn) safeCall { api.registerDevice(DeviceBody(token)).orThrow() }
    }
}
