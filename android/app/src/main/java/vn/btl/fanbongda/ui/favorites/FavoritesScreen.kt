@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.favorites

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.FixtureSummary
import vn.btl.fanbongda.data.FollowFixturesResponse
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.Routes
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FixtureRow
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.MessageView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.PlayerListItem
import vn.btl.fanbongda.ui.common.UiState

/** FR02 — danh sách yêu thích và các trận liên quan (đang diễn ra, sắp tới, kết quả gần đây). */
class FavoritesViewModel(private val c: AppContainer) : ViewModel() {
    private val owner = "favorites"
    private val _state = MutableStateFlow<UiState<FollowFixturesResponse>>(UiState.Loading)
    val state: StateFlow<UiState<FollowFixturesResponse>> = _state.asStateFlow()
    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    init {
        // Tải lại khi đăng nhập/đăng xuất hoặc khi danh sách theo dõi thay đổi
        viewModelScope.launch {
            c.account.follows.map { f -> Triple(f.teams.map { it.id }, f.competitions.map { it.id }, f.players.map { it.id }) }.distinctUntilChanged().collect { load() }
        }
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { upd ->
                val cur = (_state.value as? UiState.Success)?.data ?: return@collect
                if (c.football.meta.value?.archiveDemo != null &&
                    (cur.live + cur.upcoming + cur.recent).any { it.id == upd.id && it.status.group != upd.status.group }
                ) {
                    load(silent = true)
                    return@collect
                }
                fun List<FixtureSummary>.patch() = map { if (it.id == upd.id && upd.version >= it.version) upd else it }
                _state.value = UiState.Success(cur.copy(live = cur.live.patch(), upcoming = cur.upcoming.patch(), recent = cur.recent.patch()))
            }
        }
        viewModelScope.launch { c.liveSocket.reconnected.collect { load(silent = true) } }
    }

    fun refresh() {
        _refreshing.value = true
        load(silent = true)
    }

    fun load(silent: Boolean = false) {
        if (!c.account.isLoggedIn) {
            _state.value = UiState.Success(FollowFixturesResponse())
            c.liveSocket.clearInterest(owner)
            return
        }
        if (!silent) _state.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.account.followFixtures()) {
                is ApiResult.Ok -> {
                    _state.value = UiState.Success(r.data)
                    c.liveSocket.setInterest(owner, (r.data.live + r.data.upcoming).map { it.id }.toSet())
                }
                is ApiResult.Err -> if (!silent || _state.value !is UiState.Success) _state.value = UiState.Error(r.message, r.offline)
            }
            _refreshing.value = false
        }
    }

    override fun onCleared() {
        c.liveSocket.clearInterest(owner)
    }
}

@Composable
fun FavoritesScreen(nav: Nav) {
    val account = vn.btl.fanbongda.ui.LocalAppContainer.current.account
    val session by account.session.collectAsStateWithLifecycle()
    val follows by account.follows.collectAsStateWithLifecycle()
    val vm = appViewModel { FavoritesViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()

    Scaffold(topBar = { TopAppBar(title = { Text("Yêu thích") }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            if (session == null) {
                MessageView(
                    icon = Icons.Filled.StarBorder,
                    title = "Đăng nhập để lưu đội và giải yêu thích",
                    message = "Danh sách yêu thích được đồng bộ theo tài khoản và dùng để gửi thông báo cho bạn.",
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = { nav.login() }) { Text("Đăng nhập") }
                        OutlinedButton(onClick = { nav.register() }) { Text("Đăng ký") }
                    }
                }
                return@Column
            }
            if (follows.teams.isEmpty() && follows.competitions.isEmpty() && follows.players.isEmpty()) {
                EmptyView(
                    title = "Bạn chưa theo dõi đội hoặc giải nào",
                    message = "Nhấn biểu tượng ngôi sao ở trang đội bóng, giải đấu hoặc cầu thủ để theo dõi.",
                ) { Button(onClick = { nav.tab(Routes.EXPLORE) }) { Text("Khám phá") } }
                return@Column
            }
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                follows.teams.forEach { t ->
                    AssistChip(onClick = { nav.team(t.id) }, label = { Text(t.name) }, leadingIcon = { TeamCrest(t.name, t.logoUrl, size = 18.dp, shortName = t.shortName) })
                }
                follows.competitions.forEach { c ->
                    AssistChip(onClick = { nav.competition(c.id) }, label = { Text(c.name) }, leadingIcon = { TeamCrest(c.name, c.logoUrl, size = 18.dp) })
                }
            }
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = vm::refresh, modifier = Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                    if (follows.players.isNotEmpty()) {
                        item(key = "following-players") { SectionTitle("Cầu thủ đang theo dõi") }
                        items(follows.players, key = { "following-player-${it.id}" }) { p ->
                            PlayerListItem(p.name, p.number, p.position, p.photoUrl,
                                teamName = p.teamName, onClick = { nav.player(p.id) })
                        }
                    }
                    when (val s = state) {
                        UiState.Loading -> item { LoadingView() }
                        is UiState.Error -> item { ErrorView(s.message, onRetry = { vm.load() }) }
                        is UiState.Success -> {
                            val d = s.data
                            if (d.live.isEmpty() && d.upcoming.isEmpty() && d.recent.isEmpty()) {
                                item {
                                    EmptyView(if (d.archivedCalendar != null) "Chưa có kết quả của đội bạn theo dõi trong 7 ngày cuối mùa"
                                        else "Chưa có trận liên quan trong 14 ngày tới hoặc 7 ngày qua")
                                }
                            }
                            section("Đang diễn ra", d.live, nav)
                            section("Sắp diễn ra", d.upcoming, nav)
                            section(if (d.archivedCalendar != null) "Kết quả cuối mùa" else "Kết quả gần đây", d.recent, nav)
                        }
                    }
                }
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.section(title: String, list: List<FixtureSummary>, nav: Nav) {
    if (list.isEmpty()) return
    item(key = "t-$title") { SectionTitle(title) }
    items(list, key = { "$title-${it.id}" }) { f -> FixtureRow(f, onClick = { nav.match(f.id) }, showDate = true, showCompetition = true) }
}
