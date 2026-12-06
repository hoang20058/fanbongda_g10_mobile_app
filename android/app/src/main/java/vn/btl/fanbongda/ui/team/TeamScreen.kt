@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.team

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.Player
import vn.btl.fanbongda.data.TeamFixturesResponse
import vn.btl.fanbongda.data.TeamResponse
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FixtureRow
import vn.btl.fanbongda.ui.common.FollowButton
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.PlayerListItem
import vn.btl.fanbongda.ui.common.StandoutPlayerCard
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.Fmt
import vn.btl.fanbongda.ui.common.rememberFollowController
import vn.btl.fanbongda.ui.news.TeamNews

/** FR08 — trang đội bóng: thông tin cơ bản, lịch và kết quả, thống kê mùa, danh sách cầu thủ (nếu có). */
class TeamViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val owner = "team-$id"
    private val _team = MutableStateFlow<UiState<TeamResponse>>(UiState.Loading)
    val team: StateFlow<UiState<TeamResponse>> = _team.asStateFlow()
    private val _fixtures = MutableStateFlow<UiState<TeamFixturesResponse>>(UiState.Loading)
    val fixtures: StateFlow<UiState<TeamFixturesResponse>> = _fixtures.asStateFlow()
    private var teamJob: Job? = null
    private var fixturesJob: Job? = null

    init {
        load()
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { update ->
                val current = (_fixtures.value as? UiState.Success)?.data ?: return@collect
                val old = (current.upcoming + current.results).find { it.id == update.id } ?: return@collect
                if (old.status.group != update.status.group) {
                    loadFixtures(silent = true)
                } else {
                    _fixtures.value = UiState.Success(current.copy(
                        upcoming = current.upcoming.map { if (it.id == update.id) update else it },
                        results = current.results.map { if (it.id == update.id) update else it },
                    ))
                }
                if (old.status.group != update.status.group || old.score != update.score) loadTeam(silent = true)
            }
        }
    }

    fun load() {
        loadTeam()
        loadFixtures()
    }

    fun refreshWhileActive() {
        val data = (_team.value as? UiState.Success)?.data
        val upcoming = (_fixtures.value as? UiState.Success)?.data?.upcoming.orEmpty()
        if (data?.liveUpdates == true || upcoming.any { it.status.isLive }) {
            loadTeam(silent = true)
            loadFixtures(silent = true)
        }
    }

    private fun loadTeam(silent: Boolean = false) {
        if (teamJob?.isActive == true) return
        if (!silent) _team.value = UiState.Loading
        teamJob = viewModelScope.launch {
            when (val r = c.football.team(id)) {
                is ApiResult.Ok -> _team.value = UiState.Success(r.data)
                is ApiResult.Err -> if (_team.value !is UiState.Success) _team.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    private fun loadFixtures(silent: Boolean = false) {
        if (fixturesJob?.isActive == true) return
        if (!silent) _fixtures.value = UiState.Loading
        fixturesJob = viewModelScope.launch {
            when (val r = c.football.teamFixtures(id)) {
                is ApiResult.Ok -> {
                    _fixtures.value = UiState.Success(r.data)
                    c.liveSocket.setInterest(owner, (r.data.upcoming + r.data.results.take(3)).map { it.id }.toSet())
                }
                is ApiResult.Err -> if (_fixtures.value !is UiState.Success) _fixtures.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    override fun onCleared() { c.liveSocket.clearInterest(owner) }
}

private val POSITION_ORDER = listOf("Goalkeeper" to "Thủ môn", "Defender" to "Hậu vệ", "Midfielder" to "Tiền vệ", "Attacker" to "Tiền đạo")

@Composable
fun TeamScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "team-$id") { TeamViewModel(id, it) }
    val team by vm.team.collectAsStateWithLifecycle()
    val fixtures by vm.fixtures.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val follow = rememberFollowController(snackbar, nav)
    var tab by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(id) {
        while (true) {
            delay(30_000)
            vm.refreshWhileActive()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            val t = (team as? UiState.Success)?.data?.team
            TopAppBar(
                title = { Text(t?.name ?: "Đội bóng") },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
                actions = { if (t != null) FollowButton(follow.isFollowingTeam(t.id)) { follow.toggleTeam(t.toRef()) } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            when (val s = team) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::load)
                is UiState.Success -> {
                    val data = s.data
                    TeamHeader(data)
                    ScrollableTabRow(selectedTabIndex = tab, edgePadding = 8.dp) {
                        listOf("Lịch & kết quả", "Thống kê mùa", "Cầu thủ", "Tin tức").forEachIndexed { i, title ->
                            Tab(selected = tab == i, onClick = { tab = i }, text = { Text(title) })
                        }
                    }
                    when (tab) {
                        0 -> TeamFixtures(fixtures, onFixture = { nav.match(it) }, onRetry = vm::load)
                        1 -> SeasonStats(data, onCompetition = { nav.competition(it) })
                        2 -> SquadList(data, onPlayer = { nav.player(it) })
                        else -> TeamNews(id, onOpen = { nav.article(it) })
                    }
                }
            }
        }
    }
}

@Composable
private fun TeamHeader(data: TeamResponse) {
    val t = data.team
    Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        TeamCrest(t.name, t.logoUrl, size = 64.dp, shortName = t.shortName)
        Spacer(Modifier.width(16.dp))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(t.name, style = MaterialTheme.typography.titleLarge)
            val facts = listOfNotNull(
                t.country,
                t.founded?.let { "Thành lập $it" },
                t.venue.name?.let { v -> "Sân nhà: $v" + (t.venue.city?.let { ", $it" } ?: "") },
            )
            facts.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            if (data.competitions.isNotEmpty()) {
                Text("Tham dự: ${data.competitions.joinToString { it.name }}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun TeamFixtures(state: UiState<TeamFixturesResponse>, onFixture: (Long) -> Unit, onRetry: () -> Unit) {
    when (state) {
        UiState.Loading -> LoadingView()
        is UiState.Error -> ErrorView(state.message, onRetry)
        is UiState.Success -> {
            val d = state.data
            if (d.upcoming.isEmpty() && d.results.isEmpty()) {
                EmptyView("Chưa có trận nào của đội trong các giải được hỗ trợ")
                return
            }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                if (d.upcoming.isNotEmpty()) {
                    item { SectionTitle("Sắp diễn ra") }
                    items(d.upcoming, key = { "u${it.id}" }) { FixtureRow(it, onClick = { onFixture(it.id) }, showDate = true, showCompetition = true) }
                }
                if (d.results.isNotEmpty()) {
                    item { SectionTitle("Kết quả gần đây") }
                    items(d.results, key = { "r${it.id}" }) { FixtureRow(it, onClick = { onFixture(it.id) }, showDate = true, showCompetition = true) }
                }
            }
        }
    }
}

@Composable
private fun SeasonStats(data: TeamResponse, onCompetition: (Long) -> Unit) {
    if (data.seasonStats.isEmpty()) {
        EmptyView("Chưa có thống kê mùa giải", "Thể thức giải (ví dụ cúp) hoặc nguồn dữ liệu không cung cấp bảng xếp hạng.")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(data.seasonStats, key = { it.competitionId }) { s ->
            Card(onClick = { onCompetition(s.competitionId) }, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${s.competitionName}${s.season?.let { " • Mùa $it" } ?: ""}", style = MaterialTheme.typography.titleMedium)
                    if (s.provisional) Text("Thành tích tạm tính theo tỉ số hiện tại", style = MaterialTheme.typography.labelMedium)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Stat("Hạng", s.rank.toString())
                        Stat("Trận", s.played.toString())
                        Stat("T-H-B", "${s.win}-${s.draw}-${s.lose}")
                        Stat("Bàn thắng/thua", "${s.goalsFor}/${s.goalsAgainst}")
                        Stat("Điểm", s.points.toString())
                    }
                }
            }
        }
    }
}

@Composable
private fun Stat(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun SquadList(data: TeamResponse, onPlayer: (Long) -> Unit) {
    if (!data.squad.available && data.standout.isEmpty()) {
        EmptyView("Nguồn chưa cung cấp danh sách cầu thủ")
        return
    }
    val groups: List<Pair<String, List<Player>>> = POSITION_ORDER.map { (key, label) -> label to data.squad.players.filter { it.position == key } } +
        listOf("Khác" to data.squad.players.filter { p -> POSITION_ORDER.none { it.first == p.position } })
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        // Cầu thủ nổi bật (thành tích trong mùa)
        if (data.standout.isNotEmpty()) {
            item(key = "standout-title") { SectionTitle("Cầu thủ nổi bật") }
            items(data.standout, key = { "so-${it.category}" }) { s ->
                StandoutPlayerCard(s, showTeam = false, onPlayer = onPlayer)
            }
            item(key = "standout-scope") {
                Text(data.standoutScope, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            }
        }
        if (!data.squad.available) item(key = "no-squad") { EmptyView("Nguồn chưa cung cấp danh sách cầu thủ") }
        groups.filter { it.second.isNotEmpty() }.forEach { (label, players) ->
            item(key = "g-$label") { SectionTitle(label) }
            items(players, key = { it.id }) { p ->
                PlayerListItem(p.name, p.number, p.position, p.photoUrl,
                    details = listOfNotNull(p.age?.let { "$it tuổi" }, p.nationality).joinToString(" · "),
                    onClick = { onPlayer(p.id) })
            }
        }
    }
}
