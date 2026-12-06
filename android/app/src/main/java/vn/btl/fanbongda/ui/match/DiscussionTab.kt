@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.ChatMessage
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.util.Fmt

/**
 * FR15 — phòng thảo luận theo trận và live reaction.
 * Tin nhắn mới đến qua WebSocket (máy chủ lưu trước rồi mới phát); kết nối lại thì tải lại trang mới nhất.
 */
class DiscussionViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    data class State(
        val messages: List<ChatMessage> = emptyList(),
        val loading: Boolean = true,
        val error: String? = null,
        val hasMore: Boolean = false,
        val loadingOlder: Boolean = false,
        val maxLength: Int = 300,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val _totals = MutableStateFlow<Map<String, Int>>(emptyMap())
    val totals: StateFlow<Map<String, Int>> = _totals.asStateFlow()

    private val _allowed = MutableStateFlow(listOf("⚽", "🔥", "👏", "😮", "😢", "😡"))
    val allowed: StateFlow<List<String>> = _allowed.asStateFlow()

    private val _sending = MutableStateFlow(false)
    val sending: StateFlow<Boolean> = _sending.asStateFlow()

    /** Thông báo ngắn cho người dùng (lỗi gửi, đã báo cáo…). */
    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice.asStateFlow()

    init {
        loadLatest()
        loadReactions()
        viewModelScope.launch {
            c.liveSocket.chatEvents.collect { ev ->
                if (ev.message.fixtureId != id) return@collect
                merge(listOf(ev.message))
            }
        }
        viewModelScope.launch {
            c.liveSocket.reactions.collect { if (it.fixtureId == id) _totals.value = it.totals }
        }
        viewModelScope.launch { c.liveSocket.reconnected.collect { loadLatest(); loadReactions() } }
    }

    private fun merge(items: List<ChatMessage>) {
        val byId = _state.value.messages.associateBy { it.id }.toMutableMap()
        items.forEach { byId[it.id] = it }
        _state.value = _state.value.copy(messages = byId.values.sortedBy { it.id })
    }

    fun loadLatest() {
        viewModelScope.launch {
            when (val r = c.football.chat(id, null)) {
                is ApiResult.Ok -> {
                    merge(r.data.items)
                    _state.value = _state.value.copy(
                        loading = false,
                        error = null,
                        hasMore = if (_state.value.messages.size > r.data.items.size) _state.value.hasMore else r.data.hasMore,
                        maxLength = r.data.maxLength,
                    )
                }
                is ApiResult.Err -> _state.value = _state.value.copy(loading = false, error = r.message)
            }
        }
    }

    fun loadOlder() {
        val first = _state.value.messages.firstOrNull() ?: return
        if (_state.value.loadingOlder) return
        _state.value = _state.value.copy(loadingOlder = true)
        viewModelScope.launch {
            when (val r = c.football.chat(id, first.id)) {
                is ApiResult.Ok -> {
                    merge(r.data.items)
                    _state.value = _state.value.copy(loadingOlder = false, hasMore = r.data.hasMore)
                }
                is ApiResult.Err -> _state.value = _state.value.copy(loadingOlder = false).also { _notice.value = r.message }
            }
        }
    }

    private fun loadReactions() {
        viewModelScope.launch {
            (c.football.reactions(id) as? ApiResult.Ok)?.let {
                if (it.data.allowed.isNotEmpty()) _allowed.value = it.data.allowed
                _totals.value = it.data.totals
            }
        }
    }

    /** Trả về true nếu gửi thành công (để xóa ô nhập). */
    fun send(text: String, onSent: () -> Unit) {
        val t = text.trim()
        if (t.isEmpty() || _sending.value) return
        _sending.value = true
        viewModelScope.launch {
            when (val r = c.account.postChat(id, t)) {
                is ApiResult.Ok -> {
                    merge(listOf(r.data))
                    onSent()
                }
                is ApiResult.Err -> _notice.value = r.message
            }
            _sending.value = false
        }
    }

    fun react(emoji: String) {
        val before = _totals.value
        _totals.value = before + (emoji to ((before[emoji] ?: 0) + 1))
        viewModelScope.launch {
            val r = c.account.react(id, emoji)
            if (r is ApiResult.Err) {
                _totals.value = before
                _notice.value = r.message
            }
        }
    }

    fun report(messageId: Long, reason: String) {
        viewModelScope.launch {
            _notice.value = when (val r = c.account.reportMessage(messageId, reason)) {
                is ApiResult.Ok -> "Đã gửi báo cáo. Cảm ơn bạn đã giúp giữ phòng thảo luận lành mạnh."
                is ApiResult.Err -> r.message
            }
        }
    }

    fun clearNotice() {
        _notice.value = null
    }
}

private val REPORT_REASONS = listOf("spam" to "Spam, quảng cáo", "offensive" to "Xúc phạm, công kích", "other" to "Lý do khác")

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun DiscussionTab(d: FixtureDetail, onLogin: () -> Unit) {
    val fixtureId = d.fixture.id
    val vm = appViewModel(key = "chat-$fixtureId") { DiscussionViewModel(fixtureId, it) }
    val session by LocalAppContainer.current.account.session.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val totals by vm.totals.collectAsStateWithLifecycle()
    val allowed by vm.allowed.collectAsStateWithLifecycle()
    val sending by vm.sending.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    var input by rememberSaveable { mutableStateOf("") }
    var reportTarget by rememberSaveable { mutableStateOf<Long?>(null) }
    val listState = rememberLazyListState()
    val myId = session?.user?.id

    // Tự cuộn xuống tin mới nhất khi có tin mới
    LaunchedEffect(state.messages.lastOrNull()?.id) {
        if (state.messages.isNotEmpty()) listState.animateScrollToItem(state.messages.size)
    }

    Column(Modifier.fillMaxSize()) {
        // ---------------- live reaction
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            allowed.forEach { e ->
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerHigh,
                    onClick = { if (session == null) onLogin() else vm.react(e) },
                ) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(e, style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.padding(start = 4.dp))
                        Text("${totals[e] ?: 0}", style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
        HorizontalDivider()

        // ---------------- tin nhắn
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
            item {
                when {
                    state.loading -> Text("Đang tải tin nhắn…", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(8.dp))
                    state.error != null -> Column(Modifier.padding(8.dp)) {
                        Text(state.error ?: "", color = MaterialTheme.colorScheme.error)
                        TextButton(onClick = vm::loadLatest) { Text("Thử lại") }
                    }
                    state.hasMore -> TextButton(onClick = vm::loadOlder, enabled = !state.loadingOlder) { Text(if (state.loadingOlder) "Đang tải…" else "Xem tin cũ hơn") }
                    state.messages.isEmpty() -> Text(
                        "Chưa có tin nhắn nào. Hãy là người đầu tiên bình luận về trận đấu!",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(8.dp),
                    )
                }
            }
            items(state.messages, key = { it.id }) { m ->
                val mine = m.user.id == myId
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                    Column(
                        Modifier
                            .widthIn(max = 300.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh)
                            .combinedClickable(
                                onClick = {},
                                onLongClick = { if (!mine && !m.hidden && session != null) reportTarget = m.id },
                                onLongClickLabel = "Báo cáo tin nhắn",
                            )
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        Text(
                            "${if (mine) "Bạn" else m.user.displayName} • ${Fmt.time(m.createdAt)}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (m.hidden) {
                            Text("Tin nhắn đã bị ẩn do vi phạm quy định thảo luận", style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        } else {
                            Text(m.content ?: "", style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        }

        notice?.let {
            Surface(color = MaterialTheme.colorScheme.secondaryContainer) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(it, style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = vm::clearNotice) { Text("Đóng") }
                }
            }
        }

        // ---------------- ô nhập
        HorizontalDivider()
        if (session == null) {
            Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.Center) {
                Button(onClick = onLogin) { Text("Đăng nhập để tham gia thảo luận") }
            }
        } else {
            Row(Modifier.fillMaxWidth().imePadding().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { if (it.length <= state.maxLength) input = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Viết bình luận…") },
                    supportingText = { Text("${input.length}/${state.maxLength} • nhấn giữ tin nhắn của người khác để báo cáo") },
                    maxLines = 3,
                )
                IconButton(onClick = { vm.send(input) { input = "" } }, enabled = input.isNotBlank() && !sending) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Gửi tin nhắn")
                }
            }
        }
    }

    reportTarget?.let { target ->
        var reason by rememberSaveable { mutableStateOf("spam") }
        AlertDialog(
            onDismissRequest = { reportTarget = null },
            title = { Text("Báo cáo tin nhắn") },
            text = {
                Column {
                    REPORT_REASONS.forEach { (code, label) ->
                        Row(
                            Modifier.fillMaxWidth().selectable(selected = reason == code, onClick = { reason = code }, role = Role.RadioButton).padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = reason == code, onClick = null)
                            Text(label, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                    Text(
                        "Tin nhắn bị nhiều người báo cáo sẽ tự động bị ẩn và được quản trị viên xem xét.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontWeight = FontWeight.Normal,
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    vm.report(target, reason)
                    reportTarget = null
                }) { Text("Gửi báo cáo") }
            },
            dismissButton = { TextButton(onClick = { reportTarget = null }) { Text("Hủy") } },
        )
    }
}
