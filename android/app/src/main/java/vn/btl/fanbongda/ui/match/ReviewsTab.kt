@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.MatchReview
import vn.btl.fanbongda.data.ReviewsResponse
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.util.Fmt

/**
 * Notion mục 6 — "tính năng đánh giá để người hâm mộ chia sẻ ý kiến cá nhân về trận đấu".
 * Mỗi người 1–5 sao + nhận xét ngắn sau khi trận kết thúc; nhận xét vi phạm có thể bị báo cáo và ẩn.
 */
class ReviewsViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    data class State(
        val data: ReviewsResponse? = null,
        val loading: Boolean = true,
        val error: String? = null,
        val loadingMore: Boolean = false,
        val saving: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice.asStateFlow()

    init {
        load()
        viewModelScope.launch { c.liveSocket.reviewsUpdated.collect { if (it == id) load() } }
        viewModelScope.launch { c.liveSocket.reconnected.collect { load() } }
        // Trận vừa kết thúc → mở đánh giá
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { f ->
                if (f.id == id && f.status.isFinished && _state.value.data?.open == false) load()
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            _state.value = when (val r = c.football.reviews(id, null)) {
                is ApiResult.Ok -> _state.value.copy(data = r.data, loading = false, error = null)
                is ApiResult.Err -> _state.value.copy(loading = false, error = r.message)
            }
        }
    }

    fun loadMore() {
        val d = _state.value.data ?: return
        val last = d.items.lastOrNull() ?: return
        if (_state.value.loadingMore) return
        _state.value = _state.value.copy(loadingMore = true)
        viewModelScope.launch {
            _state.value = when (val r = c.football.reviews(id, last.id)) {
                is ApiResult.Ok -> _state.value.copy(
                    data = d.copy(items = (d.items + r.data.items).distinctBy { it.id }, hasMore = r.data.hasMore),
                    loadingMore = false,
                )
                is ApiResult.Err -> _state.value.copy(loadingMore = false).also { _notice.value = r.message }
            }
        }
    }

    fun save(rating: Int, comment: String) {
        if (_state.value.saving) return
        _state.value = _state.value.copy(saving = true)
        viewModelScope.launch {
            when (val r = c.account.saveReview(id, rating, comment)) {
                is ApiResult.Ok -> _notice.value = "Đã lưu đánh giá của bạn"
                is ApiResult.Err -> _notice.value = r.message
            }
            _state.value = _state.value.copy(saving = false)
            load()
        }
    }

    fun delete() {
        viewModelScope.launch {
            _notice.value = when (val r = c.account.deleteReview(id)) {
                is ApiResult.Ok -> "Đã xóa đánh giá"
                is ApiResult.Err -> r.message
            }
            load()
        }
    }

    fun report(reviewId: Long, reason: String) {
        viewModelScope.launch {
            _notice.value = when (val r = c.account.reportReview(reviewId, reason)) {
                is ApiResult.Ok -> "Đã gửi báo cáo. Nhận xét bị nhiều người báo cáo sẽ tự động bị ẩn."
                is ApiResult.Err -> r.message
            }
        }
    }

    fun clearNotice() {
        _notice.value = null
    }
}

private val REVIEW_REPORT_REASONS = listOf("spam" to "Spam, quảng cáo", "offensive" to "Xúc phạm, công kích", "other" to "Lý do khác")
private val STAR_COLOR = Color(0xFFF2B400)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ReviewsTab(d: FixtureDetail, onLogin: () -> Unit) {
    val fixtureId = d.fixture.id
    val vm = appViewModel(key = "reviews-$fixtureId") { ReviewsViewModel(fixtureId, it) }
    val session by LocalAppContainer.current.account.session.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    var reportTarget by rememberSaveable { mutableStateOf<Long?>(null) }

    val data = state.data
    when {
        state.loading && data == null -> {
            Text("Đang tải đánh giá…", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(16.dp))
            return
        }
        data == null -> {
            Column(Modifier.padding(16.dp)) {
                Text(state.error ?: "Không tải được đánh giá", color = MaterialTheme.colorScheme.error)
                TextButton(onClick = vm::load) { Text("Thử lại") }
            }
            return
        }
    }
    val r = data!!

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { SummaryCard(r) }

        notice?.let { msg ->
            item {
                Surface(color = MaterialTheme.colorScheme.secondaryContainer, shape = RoundedCornerShape(8.dp)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(msg, style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                        TextButton(onClick = vm::clearNotice) { Text("Đóng") }
                    }
                }
            }
        }

        item {
            when {
                !r.open -> Text(
                    when (r.reason) {
                        "in_progress" -> "Trận đang diễn ra — phần đánh giá mở khi trận kết thúc."
                        "not_started" -> "Trận chưa diễn ra. Bạn có thể đánh giá sau khi trận kết thúc."
                        else -> "Trận bị hoãn hoặc hủy nên không có đánh giá."
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                session == null -> Button(onClick = onLogin, modifier = Modifier.fillMaxWidth()) { Text("Đăng nhập để đánh giá trận đấu") }
                else -> ReviewEditor(r, saving = state.saving, onSave = vm::save, onDelete = vm::delete)
            }
        }

        if (r.items.isNotEmpty()) {
            item { Text("Ý kiến người hâm mộ", style = MaterialTheme.typography.titleMedium) }
        }
        items(r.items, key = { it.id }) { review ->
            ReviewRow(
                review,
                modifier = Modifier.combinedClickable(
                    onClick = {},
                    onLongClick = { if (!review.mine && !review.hidden && session != null) reportTarget = review.id },
                    onLongClickLabel = "Báo cáo nhận xét",
                ),
            )
            HorizontalDivider()
        }
        if (r.hasMore) {
            item {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextButton(onClick = vm::loadMore, enabled = !state.loadingMore) { Text(if (state.loadingMore) "Đang tải…" else "Xem thêm đánh giá") }
                }
            }
        }
        if (r.items.isNotEmpty() && session != null) {
            item {
                Text(
                    "Nhấn giữ một nhận xét của người khác để báo cáo nội dung vi phạm.",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    reportTarget?.let { target ->
        var reason by rememberSaveable { mutableStateOf("spam") }
        AlertDialog(
            onDismissRequest = { reportTarget = null },
            title = { Text("Báo cáo nhận xét") },
            text = {
                Column {
                    REVIEW_REPORT_REASONS.forEach { (code, label) ->
                        Row(
                            Modifier.fillMaxWidth().selectable(selected = reason == code, onClick = { reason = code }, role = Role.RadioButton).padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = reason == code, onClick = null)
                            Text(label, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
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

/** Điểm trung bình + phân bố số sao — luôn có số và chữ, không chỉ dựa vào màu (FR18). */
@Composable
private fun SummaryCard(r: ReviewsResponse) {
    val s = r.summary
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.width(110.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    s.average?.let { Fmt.rating(it) } ?: "—",
                    style = MaterialTheme.typography.displaySmall,
                    fontWeight = FontWeight.Bold,
                )
                Text("trên 5 sao", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    if (s.count == 0) "Chưa có đánh giá" else "${s.count} lượt đánh giá",
                    style = MaterialTheme.typography.labelMedium,
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (star in 5 downTo 1) {
                    val n = s.distribution[star.toString()] ?: 0
                    val frac = if (s.count > 0) n.toFloat() / s.count else 0f
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = "$star sao: $n lượt" },
                    ) {
                        Text("$star★", style = MaterialTheme.typography.labelMedium, modifier = Modifier.width(28.dp))
                        Box(
                            Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest),
                        ) {
                            Box(Modifier.fillMaxHeight().fillMaxWidth(frac).background(STAR_COLOR))
                        }
                        Text("$n", style = MaterialTheme.typography.labelMedium, modifier = Modifier.width(32.dp).padding(start = 6.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun StarPicker(value: Int, onChange: (Int) -> Unit) {
    Row {
        for (i in 1..5) {
            IconButton(onClick = { onChange(i) }, modifier = Modifier.semantics { contentDescription = "Chọn $i sao" }) {
                Icon(
                    if (i <= value) Icons.Filled.Star else Icons.Filled.StarBorder,
                    contentDescription = null,
                    tint = if (i <= value) STAR_COLOR else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(32.dp),
                )
            }
        }
    }
}

@Composable
private fun ReviewEditor(r: ReviewsResponse, saving: Boolean, onSave: (Int, String) -> Unit, onDelete: () -> Unit) {
    val mine = r.mine
    var rating by rememberSaveable(mine?.id, mine?.updatedAt) { mutableIntStateOf(mine?.rating ?: 0) }
    var comment by rememberSaveable(mine?.id, mine?.updatedAt) { mutableStateOf(mine?.comment ?: "") }
    LaunchedEffect(mine?.updatedAt) {
        rating = mine?.rating ?: 0
        comment = mine?.comment ?: ""
    }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (mine == null) "Đánh giá của bạn về trận đấu" else "Đánh giá của bạn", style = MaterialTheme.typography.titleSmall)
            if (mine?.hidden == true) {
                Text(
                    "Nhận xét của bạn đang bị ẩn do vi phạm quy định cộng đồng và không được tính vào điểm trung bình.",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            StarPicker(rating) { rating = it }
            OutlinedTextField(
                value = comment,
                onValueChange = { if (it.length <= r.maxLength) comment = it },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Chia sẻ cảm nhận về trận đấu (không bắt buộc)") },
                supportingText = { Text("${comment.length}/${r.maxLength}") },
                maxLines = 4,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = { onSave(rating, comment) }, enabled = rating in 1..5 && !saving) {
                    Text(if (saving) "Đang lưu…" else if (mine == null) "Gửi đánh giá" else "Cập nhật")
                }
                if (mine != null) TextButton(onClick = onDelete) { Text("Xóa đánh giá") }
                if (rating == 0) Text("Chọn số sao trước", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun ReviewRow(review: MatchReview, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (review.mine) "Bạn" else review.user.displayName,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            Text(
                "★".repeat(review.rating) + "☆".repeat(5 - review.rating),
                color = STAR_COLOR,
                modifier = Modifier.semantics { contentDescription = "${review.rating} trên 5 sao" },
            )
        }
        Text(Fmt.relative(review.updatedAt ?: review.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        when {
            review.hidden && !review.mine -> Text("Nhận xét đã bị ẩn", fontStyle = FontStyle.Italic, color = MaterialTheme.colorScheme.onSurfaceVariant)
            !review.comment.isNullOrBlank() -> Text(review.comment, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
