@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.news

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.NewsArticle
import vn.btl.fanbongda.data.NewsPage
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.util.Fmt

/**
 * Notion mục 4 — "Tổng hợp tin tức mới nhất về thể thao từ các nguồn tin đáng tin cậy".
 * Ứng dụng chỉ hiện tiêu đề, đoạn tóm tắt do nguồn đăng và dẫn tới bài gốc; bản tin mô phỏng luôn có nhãn.
 */
class NewsListViewModel(private val scope: Scope, private val c: AppContainer) : ViewModel() {
    sealed interface Scope {
        data object All : Scope
        data object Mine : Scope
        data class Team(val id: Long) : Scope
    }

    data class State(
        val items: List<NewsArticle> = emptyList(),
        val loading: Boolean = true,
        val error: String? = null,
        val hasMore: Boolean = false,
        val loadingMore: Boolean = false,
        val configured: Boolean = true,
        val sources: List<String> = emptyList(),
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    init {
        refresh()
        viewModelScope.launch { c.liveSocket.reconnected.collect { refresh() } }
    }

    private suspend fun fetch(before: Long?): ApiResult<NewsPage> = when (scope) {
        Scope.All -> c.football.news(null, before)
        Scope.Mine -> c.account.myNews(before)
        is Scope.Team -> c.football.news(scope.id, before)
    }

    fun refresh() {
        _state.value = _state.value.copy(loading = _state.value.items.isEmpty(), error = null)
        viewModelScope.launch {
            _state.value = when (val r = fetch(null)) {
                is ApiResult.Ok -> State(
                    items = r.data.items,
                    loading = false,
                    hasMore = r.data.hasMore,
                    configured = r.data.configured,
                    sources = r.data.sources,
                )
                is ApiResult.Err -> _state.value.copy(loading = false, error = r.message)
            }
        }
    }

    fun loadMore() {
        val last = _state.value.items.lastOrNull() ?: return
        if (_state.value.loadingMore) return
        _state.value = _state.value.copy(loadingMore = true)
        viewModelScope.launch {
            _state.value = when (val r = fetch(last.id)) {
                is ApiResult.Ok -> _state.value.copy(
                    items = (_state.value.items + r.data.items).distinctBy { it.id },
                    hasMore = r.data.hasMore,
                    loadingMore = false,
                )
                is ApiResult.Err -> _state.value.copy(loadingMore = false, error = r.message)
            }
        }
    }
}

@Composable
fun NewsScreen(nav: Nav) {
    val session by LocalAppContainer.current.account.session.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val all = appViewModel(key = "news-all") { NewsListViewModel(NewsListViewModel.Scope.All, it) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Tin tức") },
                actions = { IconButton(onClick = all::refresh) { Icon(Icons.Filled.Refresh, contentDescription = "Tải lại tin tức") } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            if (session != null) {
                TabRow(selectedTabIndex = tab) {
                    listOf("Mới nhất", "Đội của tôi").forEachIndexed { i, title ->
                        Tab(selected = tab == i, onClick = { tab = i }, text = { Text(title) })
                    }
                }
            }
            if (session != null && tab == 1) {
                val mine = appViewModel(key = "news-mine-${session?.user?.id}") { NewsListViewModel(NewsListViewModel.Scope.Mine, it) }
                NewsList(
                    vm = mine,
                    onOpen = { nav.article(it) },
                    emptyTitle = "Chưa có tin về đội bạn theo dõi",
                    emptyMessage = "Theo dõi đội bóng hoặc cầu thủ để xem tin liên quan tại đây. Bật \"Tin tức về đội yêu thích\" trong Cài đặt thông báo để nhận thông báo khi có bài mới.",
                )
            } else {
                NewsList(vm = all, onOpen = { nav.article(it) }, emptyTitle = "Chưa có tin tức", emptyMessage = null)
            }
        }
    }
}

/** Danh sách tin dùng chung cho màn Tin tức và tab Tin tức của trang đội. */
@Composable
fun NewsList(vm: NewsListViewModel, onOpen: (Long) -> Unit, emptyTitle: String, emptyMessage: String?) {
    val state by vm.state.collectAsStateWithLifecycle()
    when {
        state.loading -> LoadingView()
        state.error != null && state.items.isEmpty() -> ErrorView(state.error ?: "", onRetry = vm::refresh)
        !state.configured -> EmptyView(
            "Chưa cấu hình nguồn tin",
            "Quản trị viên cần khai báo nguồn RSS (NEWS_FEEDS) ở backend để ứng dụng tổng hợp tin tức.",
        )
        state.items.isEmpty() -> EmptyView(emptyTitle, emptyMessage)
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            if (state.sources.isNotEmpty()) {
                item {
                    Text(
                        "Nguồn: ${state.sources.joinToString(", ")}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                }
            }
            items(state.items, key = { it.id }) { a ->
                NewsCard(a, onClick = { onOpen(a.id) })
                HorizontalDivider()
            }
            if (state.hasMore) {
                item {
                    Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                        TextButton(onClick = vm::loadMore, enabled = !state.loadingMore) {
                            Text(if (state.loadingMore) "Đang tải…" else "Xem tin cũ hơn")
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun NewsCard(a: NewsArticle, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                "${a.sourceName} • ${Fmt.relative(a.publishedAt)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(a.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 3, overflow = TextOverflow.Ellipsis)
            a.summary?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            if (a.simulated || a.teams.isNotEmpty()) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (a.simulated) Tag("Bản tin mô phỏng", MaterialTheme.colorScheme.tertiary)
                    a.teams.forEach { t -> Tag(t.name, MaterialTheme.colorScheme.primary) }
                }
            }
        }
        a.imageUrl?.let { url ->
            AsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(width = 96.dp, height = 72.dp).clip(RoundedCornerShape(8.dp)),
            )
        }
    }
}

/** Tab "Tin tức" trong trang đội (FR08 + Notion mục 4). */
@Composable
fun TeamNews(teamId: Long, onOpen: (Long) -> Unit) {
    val vm = appViewModel(key = "news-team-$teamId") { NewsListViewModel(NewsListViewModel.Scope.Team(teamId), it) }
    NewsList(vm = vm, onOpen = onOpen, emptyTitle = "Chưa có tin về đội này", emptyMessage = "Tin được gắn với đội khi bài viết nhắc tới tên đội.")
}
