package vn.btl.fanbongda

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import vn.btl.fanbongda.data.AccountRepository
import vn.btl.fanbongda.data.ApiService
import vn.btl.fanbongda.data.AppJson
import vn.btl.fanbongda.data.FootballRepository
import vn.btl.fanbongda.data.LanBackendDiscovery
import vn.btl.fanbongda.data.LiveSocket
import vn.btl.fanbongda.data.SessionStore
import vn.btl.fanbongda.notifications.NotificationHelper
import vn.btl.fanbongda.notifications.PushRegistrar
import java.util.concurrent.TimeUnit

/** Khởi tạo phụ thuộc thủ công (không dùng framework DI cho gọn). */
class AppContainer(context: Context) {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val baseUrl: String = BuildConfig.API_BASE_URL

    val sessionStore = SessionStore(context)

    private val okHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .apply {
            val url = baseUrl.toHttpUrl()
            if (BuildConfig.DEBUG && BuildConfig.LAN_DISCOVERY && !url.isHttps && url.encodedPath == "/") {
                addInterceptor(LanBackendDiscovery(url))
            }
        }
        .addInterceptor { chain ->
            val token = sessionStore.token
            val req = if (token != null) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                chain.request()
            }
            chain.proceed(req)
        }
        .apply {
            if (BuildConfig.DEBUG) addInterceptor(HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC })
        }
        .build()

    private val api: ApiService = Retrofit.Builder()
        .baseUrl(baseUrl)
        .client(okHttp)
        .addConverterFactory(AppJson.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(ApiService::class.java)

    val football = FootballRepository(api)
    val account = AccountRepository(api, sessionStore)
    val liveSocket = LiveSocket(okHttp, baseUrl, { sessionStore.token }, appScope)
    val notifications = NotificationHelper(context)
    val push = PushRegistrar(context, account, appScope)

    init {
        account.onSessionChanged = { session ->
            liveSocket.restart()
            if (session != null) push.registerIfPossible()
        }
        // Thông báo đến qua WebSocket khi ứng dụng đang mở (không cần FCM)
        appScope.launch {
            liveSocket.notifications.collect { notifications.show(it) }
        }
    }
}
