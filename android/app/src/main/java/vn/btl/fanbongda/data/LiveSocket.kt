package vn.btl.fanbongda.data

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.min

/**
 * Kết nối WebSocket tới backend (FR06, NFR03).
 *  - Mỗi màn hình khai báo các trận đang xem; socket đăng ký hợp của tất cả.
 *  - Mất kết nối → tự kết nối lại với backoff (1s, 2s, 4s… tối đa 30s).
 *  - Kết nối lại thành công → phát [reconnected] để màn hình tải lại snapshot qua REST,
 *    bù những cập nhật đã bỏ lỡ.
 */
class LiveSocket(
    private val client: OkHttpClient,
    baseUrl: String,
    private val tokenProvider: () -> String?,
    private val scope: CoroutineScope,
) {
    enum class State { CONNECTING, CONNECTED, DISCONNECTED }

    private val wsUrl = baseUrl.trimEnd('/').replaceFirst("http", "ws") + "/ws"

    private val _state = MutableStateFlow(State.DISCONNECTED)
    val state: StateFlow<State> = _state.asStateFlow()

    private val _fixtureUpdates = MutableSharedFlow<FixtureSummary>(extraBufferCapacity = 64)
    val fixtureUpdates: SharedFlow<FixtureSummary> = _fixtureUpdates.asSharedFlow()

    private val _analysisReady = MutableSharedFlow<Long>(extraBufferCapacity = 16)
    val analysisReady: SharedFlow<Long> = _analysisReady.asSharedFlow()

    private val _notifications = MutableSharedFlow<IncomingNotification>(extraBufferCapacity = 16)
    val notifications: SharedFlow<IncomingNotification> = _notifications.asSharedFlow()

    private val _chatEvents = MutableSharedFlow<ChatEvent>(extraBufferCapacity = 64)
    val chatEvents: SharedFlow<ChatEvent> = _chatEvents.asSharedFlow()

    private val _reactions = MutableSharedFlow<ReactionUpdate>(extraBufferCapacity = 32)
    val reactions: SharedFlow<ReactionUpdate> = _reactions.asSharedFlow()

    private val _votesUpdated = MutableSharedFlow<Long>(extraBufferCapacity = 16)
    val votesUpdated: SharedFlow<Long> = _votesUpdated.asSharedFlow()

    /** Notion mục 6: có người đánh giá/sửa đánh giá trận → tải lại */
    private val _reviewsUpdated = MutableSharedFlow<Long>(extraBufferCapacity = 16)
    val reviewsUpdated: SharedFlow<Long> = _reviewsUpdated.asSharedFlow()

    private val _reconnected = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val reconnected: SharedFlow<Unit> = _reconnected.asSharedFlow()

    private val interests = ConcurrentHashMap<String, Set<Long>>()
    private val subscribed = mutableSetOf<Long>()
    private var socket: WebSocket? = null
    @Volatile
    private var generation = 0
    private var reconnectJob: Job? = null
    private var attempts = 0
    private var everConnected = false
    private var running = false

    fun start() {
        if (running) return
        running = true
        connect()
    }

    /** Kết nối lại với token mới (sau khi đăng nhập/đăng xuất). */
    fun restart() {
        generation++
        socket?.cancel()
        socket = null
        reconnectJob?.cancel()
        attempts = 0
        running = true
        connect()
    }

    fun setInterest(owner: String, fixtureIds: Set<Long>) {
        interests[owner] = fixtureIds
        syncSubscriptions()
    }

    fun clearInterest(owner: String) {
        interests.remove(owner)
        syncSubscriptions()
    }

    @Synchronized
    private fun syncSubscriptions() {
        val wanted = interests.values.flatten().toSet()
        val ws = socket ?: return
        if (_state.value != State.CONNECTED) return
        val add = wanted - subscribed
        val remove = subscribed - wanted
        if (add.isNotEmpty()) ws.send(message("subscribe", add))
        if (remove.isNotEmpty()) ws.send(message("unsubscribe", remove))
        subscribed.clear()
        subscribed.addAll(wanted)
    }

    private fun message(type: String, ids: Set<Long>): String = buildJsonObject {
        put("type", type)
        put("fixtureIds", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } })
    }.toString()

    private fun connect() {
        _state.value = State.CONNECTING
        val token = tokenProvider()
        val url = if (token != null) "$wsUrl?token=$token" else wsUrl
        val request = Request.Builder().url(url).build()
        val gen = ++generation
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (gen != generation) return
                socket = webSocket
                attempts = 0
                _state.value = State.CONNECTED
                synchronized(this@LiveSocket) { subscribed.clear() }
                syncSubscriptions()
                if (everConnected) _reconnected.tryEmit(Unit)
                everConnected = true
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (gen == generation) handle(text)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (gen == generation) scheduleReconnect()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.w("LiveSocket", "Mất kết nối WebSocket: ${t.message}")
                if (gen == generation) scheduleReconnect()
            }
        })
    }

    private fun scheduleReconnect() {
        _state.value = State.DISCONNECTED
        if (!running) return
        reconnectJob?.cancel()
        val delayMs = min(30_000L, 1000L shl min(attempts, 5))
        attempts++
        reconnectJob = scope.launch {
            delay(delayMs)
            connect()
        }
    }

    private fun handle(text: String) {
        val obj: JsonObject = try {
            AppJson.parseToJsonElement(text).jsonObject
        } catch (_: Exception) {
            return
        }
        when (obj["type"]?.jsonPrimitive?.contentOrNull) {
            "fixture_update" -> obj["fixture"]?.let {
                runCatching { AppJson.decodeFromJsonElement(FixtureSummary.serializer(), it) }
                    .onSuccess { f -> _fixtureUpdates.tryEmit(f) }
            }
            "analysis_ready" -> obj["fixtureId"]?.jsonPrimitive?.longOrNull?.let { _analysisReady.tryEmit(it) }
            "votes_updated" -> obj["fixtureId"]?.jsonPrimitive?.longOrNull?.let { _votesUpdated.tryEmit(it) }
            "reviews_updated" -> obj["fixtureId"]?.jsonPrimitive?.longOrNull?.let { _reviewsUpdated.tryEmit(it) }
            "chat_message", "chat_hidden", "chat_restored" -> obj["message"]?.let {
                val kind = obj["type"]?.jsonPrimitive?.contentOrNull ?: return@let
                runCatching { AppJson.decodeFromJsonElement(ChatMessage.serializer(), it) }
                    .onSuccess { m -> _chatEvents.tryEmit(ChatEvent(kind.removePrefix("chat_"), m)) }
            }
            "reactions" -> {
                val fid = obj["fixtureId"]?.jsonPrimitive?.longOrNull
                val totals = obj["totals"]?.jsonObject?.mapValues { (_, v) -> v.jsonPrimitive.intOrNull ?: 0 }
                if (fid != null && totals != null) _reactions.tryEmit(ReactionUpdate(fid, totals))
            }
            "notification" -> obj["notification"]?.jsonObject?.let { n ->
                val id = n["id"]?.jsonPrimitive?.longOrNull ?: return@let
                _notifications.tryEmit(
                    IncomingNotification(
                        id = id,
                        type = n["type"]?.jsonPrimitive?.contentOrNull ?: "",
                        title = n["title"]?.jsonPrimitive?.contentOrNull ?: "",
                        body = n["body"]?.jsonPrimitive?.contentOrNull ?: "",
                        fixtureId = n["fixtureId"]?.jsonPrimitive?.longOrNull,
                        articleId = n["articleId"]?.jsonPrimitive?.longOrNull,
                    ),
                )
            }
        }
    }
}
