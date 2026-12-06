package vn.btl.fanbongda.data

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/** REST API của backend. Mobile không gọi trực tiếp nhà cung cấp dữ liệu (mục 8, NFR04). */
interface ApiService {
    @GET("api/meta")
    suspend fun meta(): Meta

    // ---------------- lịch, trận đấu
    @GET("api/fixtures")
    suspend fun fixtures(
        @Query("from") from: String,
        @Query("to") to: String,
        @Query("status") status: String,
    ): FixtureListResponse

    @GET("api/fixtures/{id}")
    suspend fun fixture(@Path("id") id: Long): FixtureDetail

    @GET("api/fixtures/{id}/standings")
    suspend fun fixtureStandings(@Path("id") id: Long): StandingsResponse

    @GET("api/fixtures/{id}/h2h")
    suspend fun headToHead(@Path("id") id: Long): H2HResponse

    @GET("api/fixtures/{id}/analysis")
    suspend fun analysis(@Path("id") id: Long): AnalysisResponse

    // ---------------- giải đấu, đội bóng, tìm kiếm
    @GET("api/competitions")
    suspend fun competitions(): CompetitionsResponse

    @GET("api/competitions/{id}")
    suspend fun competition(@Path("id") id: Long, @Query("seasonId") seasonId: Long? = null): CompetitionDetailResponse

    @GET("api/competitions/{id}/standout")
    suspend fun competitionStandout(@Path("id") id: Long, @Query("seasonId") seasonId: Long? = null): StandoutResponse

    @GET("api/competitions/{id}/fixtures")
    suspend fun competitionFixtures(@Path("id") id: Long, @Query("seasonId") seasonId: Long? = null): CompetitionFixturesResponse

    @GET("api/competitions/{id}/standings")
    suspend fun standings(@Path("id") id: Long, @Query("seasonId") seasonId: Long? = null): StandingsResponse

    @GET("api/teams/{id}")
    suspend fun team(@Path("id") id: Long): TeamResponse

    @GET("api/teams/{id}/fixtures")
    suspend fun teamFixtures(@Path("id") id: Long): TeamFixturesResponse

    @GET("api/search")
    suspend fun search(@Query("q") q: String): SearchResponse

    // ---------------- tài khoản
    @POST("api/auth/register")
    suspend fun register(@Body body: RegisterBody): AuthResponse

    @POST("api/auth/login")
    suspend fun login(@Body body: LoginBody): AuthResponse

    @POST("api/auth/logout")
    suspend fun logout(@Body body: LogoutBody): Response<Unit>

    @GET("api/me")
    suspend fun me(): MeResponse

    @POST("api/me/onboarded")
    suspend fun markOnboarded(): Response<Unit>

    @GET("api/me/follows")
    suspend fun follows(): FollowsResponse

    @PUT("api/me/follows/{type}/{id}")
    suspend fun follow(@Path("type") type: String, @Path("id") id: Long): Response<Unit>

    @DELETE("api/me/follows/{type}/{id}")
    suspend fun unfollow(@Path("type") type: String, @Path("id") id: Long): Response<Unit>

    @GET("api/me/follows/fixtures")
    suspend fun followFixtures(): FollowFixturesResponse

    @GET("api/me/notification-preferences")
    suspend fun notificationPrefs(): NotificationPrefs

    @PUT("api/me/notification-preferences")
    suspend fun updateNotificationPrefs(@Body body: NotificationPrefsUpdate): NotificationPrefs

    @POST("api/me/devices")
    suspend fun registerDevice(@Body body: DeviceBody): Response<Unit>

    // ================= P1
    @GET("api/players/{id}")
    suspend fun player(@Path("id") id: Long): PlayerProfileResponse

    @GET("api/players/{id}/profile")
    suspend fun playerDossier(@Path("id") id: Long): PlayerDossier

    @GET("api/players/{id}/matches")
    suspend fun playerMatchHistory(@Path("id") id: Long, @Query("offset") offset: Int, @Query("source") source: String?): PlayerMatchHistory

    @GET("api/fixtures/{id}/players")
    suspend fun fixturePlayers(@Path("id") id: Long): FixturePlayersResponse

    @GET("api/fixtures/{id}/absences")
    suspend fun fixtureAbsences(@Path("id") id: Long): FixtureAbsencesResponse

    @GET("api/fixtures/{id}/ask")
    suspend fun questionSuggestions(@Path("id") id: Long): QaSuggestions

    @POST("api/fixtures/{id}/ask")
    suspend fun ask(@Path("id") id: Long, @Body body: QuestionBody): QaResponse

    @GET("api/fixtures/{id}/insight")
    suspend fun insight(@Path("id") id: Long): InsightResponse

    @GET("api/fixtures/{id}/chat")
    suspend fun chat(@Path("id") id: Long, @Query("before") before: Long?, @Query("limit") limit: Int = 30): ChatPage

    @POST("api/fixtures/{id}/chat")
    suspend fun postChat(@Path("id") id: Long, @Body body: ChatPostBody): ChatMessage

    @POST("api/chat/messages/{id}/report")
    suspend fun reportMessage(@Path("id") messageId: Long, @Body body: ReportBody): Response<Unit>

    @GET("api/fixtures/{id}/reactions")
    suspend fun reactions(@Path("id") id: Long): ReactionsResponse

    @POST("api/fixtures/{id}/reactions")
    suspend fun react(@Path("id") id: Long, @Body body: ReactionBody): Response<Unit>

    @GET("api/fixtures/{id}/prediction")
    suspend fun prediction(@Path("id") id: Long): PredictionState

    @PUT("api/fixtures/{id}/prediction")
    suspend fun savePrediction(@Path("id") id: Long, @Body body: PredictionBody): PredictionSaved

    @GET("api/fixtures/{id}/votes")
    suspend fun votes(@Path("id") id: Long): VotesResponse

    @PUT("api/fixtures/{id}/vote")
    suspend fun vote(@Path("id") id: Long, @Body body: VoteBody): VotesResponse

    @GET("api/me/fan-stats")
    suspend fun fanStats(): FanStats

    // ================= Ý tưởng Notion còn lại + P2
    @GET("api/news")
    suspend fun news(@Query("teamId") teamId: Long?, @Query("before") before: Long?, @Query("limit") limit: Int = 20): NewsPage

    @GET("api/me/news")
    suspend fun myNews(@Query("before") before: Long?, @Query("limit") limit: Int = 20): NewsPage

    @GET("api/news/{id}")
    suspend fun article(@Path("id") id: Long): NewsArticle

    @GET("api/fixtures/{id}/reviews")
    suspend fun reviews(@Path("id") id: Long, @Query("before") before: Long?, @Query("limit") limit: Int = 20): ReviewsResponse

    @PUT("api/fixtures/{id}/review")
    suspend fun saveReview(@Path("id") id: Long, @Body body: ReviewBody): MatchReview

    @DELETE("api/fixtures/{id}/review")
    suspend fun deleteReview(@Path("id") id: Long): Response<Unit>

    @POST("api/reviews/{id}/report")
    suspend fun reportReview(@Path("id") reviewId: Long, @Body body: ReportBody): Response<Unit>

    @GET("api/fixtures/{id}/pitch")
    suspend fun pitch(@Path("id") id: Long): PitchResponse
}
