@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.competition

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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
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
import vn.btl.fanbongda.data.CompetitionDetailResponse
import vn.btl.fanbongda.data.CompetitionFixturesResponse
import vn.btl.fanbongda.data.StandingRow
import vn.btl.fanbongda.data.StandingsResponse
import vn.btl.fanbongda.data.StandoutResponse
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FixtureRow
import vn.btl.fanbongda.ui.common.FollowButton
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.StandoutPlayerCard
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.common.rememberFollowController
import vn.btl.fanbongda.ui.util.Fmt

/** FR08 — trang giải đấu: thông tin mùa, lịch, kết quả và bảng xếp hạng nếu thể thức và nguồn hỗ trợ. */
class CompetitionViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _info = MutableStateFlow<UiState<CompetitionDetailResponse>>(UiState.Loading)
    val info: StateFlow<UiState<CompetitionDetailResponse>> = _info.asStateFlow()
    private val _fixtures = MutableStateFlow<UiState<CompetitionFixturesResponse>>(UiState.Loading)
    val fixtures: StateFlow<UiState<CompetitionFixturesResponse>> = _fixtures.asStateFlow()
    private val _standings = MutableStateFlow<UiState<StandingsResponse>>(UiState.Loading)
    val standings: StateFlow<UiState<StandingsResponse>> = _standings.asStateFlow()
    private val _standout = MutableStateFlow<UiState<StandoutResponse>>(UiState.Loading)
    val standout: StateFlow<UiState<StandoutResponse>> = _standout.asStateFlow()
    private val _selectedSeason = MutableStateFlow<Long?>(null)
    val selectedSeason = _selectedSeason.asStateFlow()
    private val _teams = MutableStateFlow<UiState<CompetitionDetailResponse>>(UiState.Loading)
    val teams = _teams.asStateFlow()
    private var seasonJob: Job? = null
    private var standoutJob: Job? = null
    private var standingsJob: Job? = null

    fun loadStandout(silent: Boolean = false) {
        val season = _selectedSeason.value
        standoutJob?.cancel()
        if (!silent) _standout.value = UiState.Loading
        standoutJob = viewModelScope.launch {
            when (val result = c.football.competitionStandout(id, season)) {
                is ApiResult.Ok -> _standout.value = UiState.Success(result.data)
                is ApiResult.Err -> if (_standout.value !is UiState.Success) _standout.value = UiState.Error(result.message, result.offline)
            }
        }
    }

    fun loadStandings(silent: Boolean = false) {
        val season = _selectedSeason.value
        if (standingsJob?.isActive == true) return
        if (!silent) _standings.value = UiState.Loading
        standingsJob = viewModelScope.launch {
            when (val result = c.football.standings(id, season)) {
                is ApiResult.Ok -> _standings.value = UiState.Success(result.data)
                is ApiResult.Err -> if (_standings.value !is UiState.Success) _standings.value = UiState.Error(result.message, result.offline)
            }
        }
    }

    init {
        load()
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { update ->
                if (update.competition.id != id) return@collect
                val current = (_fixtures.value as? UiState.Success)?.data ?: return@collect
                _fixtures.value = UiState.Success(current.copy(rounds = current.rounds.map { round ->
                    if (round.fixtures.none { it.id == update.id }) round
                    else round.copy(fixtures = round.fixtures.map { if (it.id == update.id) update else it })
                }))
            }
        }
    }

    fun load() {
        val loaded = (_info.value as? UiState.Success)?.data
        if (loaded != null) {
            loadSeason(_selectedSeason.value, loaded.takeIf { it.competition.season?.id == _selectedSeason.value })
            return
        }
        viewModelScope.launch {
            _info.value = UiState.Loading
            when (val r = c.football.competition(id)) {
                is ApiResult.Ok -> {
                    _info.value = UiState.Success(r.data)
                    loadSeason(r.data.competition.season?.id, r.data)
                }
                is ApiResult.Err -> _info.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    fun selectSeason(seasonId: Long) {
        if (seasonId != _selectedSeason.value) loadSeason(seasonId)
    }

    private fun loadSeason(seasonId: Long?, initial: CompetitionDetailResponse? = null) {
        seasonJob?.cancel()
        standoutJob?.cancel()
        standingsJob?.cancel()
        standingsJob = null
        _selectedSeason.value = seasonId
        _fixtures.value = UiState.Loading
        _standings.value = UiState.Loading
        _standout.value = UiState.Loading
        _teams.value = initial?.let { UiState.Success(it) } ?: UiState.Loading
        seasonJob = viewModelScope.launch {
            if (initial == null) launch {
                _teams.value = when (val r = c.football.competition(id, seasonId)) {
                    is ApiResult.Ok -> UiState.Success(r.data)
                    is ApiResult.Err -> UiState.Error(r.message, r.offline)
                }
            }
            launch {
                _fixtures.value = when (val r = c.football.competitionFixtures(id, seasonId)) {
                    is ApiResult.Ok -> UiState.Success(r.data)
                    is ApiResult.Err -> UiState.Error(r.message, r.offline)
                }
            }
        }
    }
}

@Composable
fun CompetitionScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "competition-$id") { CompetitionViewModel(id, it) }
    val info by vm.info.collectAsStateWithLifecycle()
    val fixtures by vm.fixtures.collectAsStateWithLifecycle()
    val standings by vm.standings.collectAsStateWithLifecycle()
    val standout by vm.standout.collectAsStateWithLifecycle()
    val selectedSeason by vm.selectedSeason.collectAsStateWithLifecycle()
    val teams by vm.teams.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val follow = rememberFollowController(snackbar, nav)
    var tab by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(tab, selectedSeason, info is UiState.Success) {
        if (info !is UiState.Success) return@LaunchedEffect
        if (tab == 1) vm.loadStandings()
        if (tab == 3) vm.loadStandout()
    }
    val currentSeason = (info as? UiState.Success)?.data?.seasons?.firstOrNull()?.id
    val liveUpdates = when (tab) {
        1 -> (standings as? UiState.Success)?.data?.liveUpdates == true
        3 -> (standout as? UiState.Success)?.data?.liveUpdates == true
        else -> false
    }
    LaunchedEffect(tab, selectedSeason, currentSeason, liveUpdates) {
        if ((tab == 1 || tab == 3) && (liveUpdates || currentSeason != null && currentSeason == selectedSeason)) {
            while (true) {
                delay(if (liveUpdates) 30_000 else 60_000)
                if (tab == 1) vm.loadStandings(silent = true) else vm.loadStandout(silent = true)
            }
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            val c = (info as? UiState.Success)?.data?.competition
            TopAppBar(
                title = { Text(c?.name ?: "Giải đấu", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
                actions = { if (c != null) FollowButton(follow.isFollowingCompetition(c.id)) { follow.toggleCompetition(c.toRef()) } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            when (val s = info) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::load)
                is UiState.Success -> {
                    val c = s.data.competition
                    Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        TeamCrest(c.name, c.logoUrl, size = 56.dp)
                        Spacer(Modifier.width(16.dp))
                        Column {
                            Text(c.name, style = MaterialTheme.typography.titleLarge)
                            Text(
                                listOfNotNull(c.country, if (c.type == "cup") "Cúp" else "Giải vô địch").joinToString(" • "),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            c.season?.takeIf { s.data.seasons.size < 2 }?.let { se ->
                                val range = if (se.startDate != null && se.endDate != null) " (${se.startDate} → ${se.endDate})" else ""
                                Text("Mùa ${se.label}$range", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    if (s.data.seasons.size > 1) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            s.data.seasons.forEach { season ->
                                FilterChip(
                                    selected = season.id == selectedSeason,
                                    onClick = { vm.selectSeason(season.id) },
                                    label = { Text("Mùa ${season.label}") },
                                )
                            }
                        }
                    }
                    ScrollableTabRow(selectedTabIndex = tab, edgePadding = 12.dp) {
                        listOf("Lịch & kết quả", "Bảng xếp hạng", "Đội bóng", "Cầu thủ nổi bật").forEachIndexed { i, title ->
                            Tab(selected = tab == i, onClick = { tab = i }, text = { Text(title) })
                        }
                    }
                    when (tab) {
                        0 -> RoundsList(fixtures, onFixture = { nav.match(it) }, onRetry = vm::load)
                        1 -> StandingsTable(standings, onTeam = { nav.team(it) }, onRetry = { vm.loadStandings() })
                        2 -> when (val state = teams) {
                            UiState.Loading -> LoadingView()
                            is UiState.Error -> ErrorView(state.message, onRetry = vm::load)
                            is UiState.Success -> LazyColumn(Modifier.fillMaxSize()) {
                                if (state.data.teams.isEmpty()) item { EmptyView("Chưa có danh sách đội") }
                                items(state.data.teams, key = { it.id }) { t ->
                                    ListItem(
                                        modifier = Modifier.clickable { nav.team(t.id) },
                                        leadingContent = { TeamCrest(t.name, t.logoUrl, size = 32.dp, shortName = t.shortName) },
                                        headlineContent = { Text(t.name) },
                                        trailingContent = { FollowButton(follow.isFollowingTeam(t.id)) { follow.toggleTeam(t) } },
                                    )
                                }
                            }
                        }
                        3 -> when (val state = standout) {
                            UiState.Loading -> LoadingView()
                            is UiState.Error -> ErrorView(state.message, onRetry = { vm.loadStandout() })
                            is UiState.Success -> {
                                if (state.data.items.isEmpty()) {
                                    EmptyView("Chưa có thống kê cầu thủ của mùa này")
                                } else {
                                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 12.dp)) {
                                        item {
                                            Text("Thành tích cầu thủ trong mùa đang chọn",
                                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                                style = MaterialTheme.typography.bodySmall)
                                        }
                                        items(state.data.items, key = { it.category }) {
                                            StandoutPlayerCard(it, showTeam = true, onPlayer = nav::player)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RoundsList(state: UiState<CompetitionFixturesResponse>, onFixture: (Long) -> Unit, onRetry: () -> Unit) {
    when (state) {
        UiState.Loading -> LoadingView()
        is UiState.Error -> ErrorView(state.message, onRetry)
        is UiState.Success -> {
            val rounds = state.data.rounds
            if (rounds.isEmpty()) {
                EmptyView("Chưa có lịch thi đấu")
                return
            }
            // Mở sẵn ở vòng hiện tại: vòng đầu tiên còn trận chưa kết thúc
            val currentRound = rounds.indexOfFirst { r -> r.fixtures.any { !it.status.isFinished && it.status.group != "cancelled" } }.let { if (it < 0) rounds.lastIndex else it }
            val firstItemIndex = rounds.take(currentRound).sumOf { it.fixtures.size + 1 }
            val listState = rememberLazyListState()
            LaunchedEffect(firstItemIndex) { listState.scrollToItem(firstItemIndex) }
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 24.dp)) {
                rounds.forEachIndexed { i, r ->
                    item(key = "round-$i") {
                        val date = Fmt.shortDateOf(r.fixtures.firstOrNull()?.kickoffAt)
                        if (r.round == null) SectionTitle(date)
                        else SectionTitle(r.round, trailing = { Text(date, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(end = 8.dp)) })
                    }
                    items(r.fixtures, key = { it.id }) { f -> FixtureRow(f, onClick = { onFixture(f.id) }, showDate = true) }
                }
            }
        }
    }
}

@Composable
internal fun StandingsTable(
    state: UiState<StandingsResponse>,
    onTeam: (Long) -> Unit,
    onRetry: () -> Unit,
    highlightedTeams: Set<Long> = emptySet(),
) {
    when (state) {
        UiState.Loading -> LoadingView()
        is UiState.Error -> ErrorView(state.message, onRetry)
        is UiState.Success -> {
            val d = state.data
            if (!d.available) {
                EmptyView(
                    title = if (d.reason == "format") "Giải đấu không có bảng xếp hạng" else "Chưa có dữ liệu bảng xếp hạng",
                    message = if (d.reason == "format") "Thể thức loại trực tiếp không dùng bảng điểm." else "Đang chờ bảng xếp hạng của mùa giải này từ nguồn.",
                ) {
                    if (d.reason != "format") TextButton(onClick = onRetry) { Text("Tải lại") }
                }
                return
            }
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                if (d.provisional) item {
                    Text("BXH tạm tính theo tỉ số hiện tại", style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                }
                d.groups.forEach { g ->
                    if (g.name.isNotBlank()) item(key = "g-${g.name}") { SectionTitle(g.name) }
                    item(key = "h-${g.name}") { HeaderRow() }
                    items(g.rows, key = { "${g.name}-${it.team.id}" }) { r -> StandingLine(r, onTeam, r.team.id in highlightedTeams) }
                }
                item {
                    Text(
                        "Tr: số trận • T/H/B: thắng/hòa/bại • HS: hiệu số • Đ: điểm",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
        }
    }
}

private val COL = 30.dp

@Composable
private fun HeaderRow() {
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Cell("#", 28.dp)
        Text("Đội", style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
        listOf("Tr", "T", "H", "B", "HS", "Đ").forEach { Cell(it, COL, bold = it == "Đ") }
    }
    HorizontalDivider()
}

@Composable
private fun StandingLine(r: StandingRow, onTeam: (Long) -> Unit, highlighted: Boolean) {
    Row(
        Modifier.fillMaxWidth().clickable { onTeam(r.team.id) }.padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cell(r.rank.toString(), 28.dp)
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TeamCrest(r.team.name, r.team.logoUrl, size = 20.dp, shortName = r.team.shortName)
            Text(r.team.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontWeight = if (highlighted) FontWeight.Bold else FontWeight.Normal,
                color = if (r.live || highlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
        }
        Cell(r.played.toString(), COL)
        Cell(r.win.toString(), COL)
        Cell(r.draw.toString(), COL)
        Cell(r.lose.toString(), COL)
        Cell(if (r.goalDiff > 0) "+${r.goalDiff}" else r.goalDiff.toString(), COL)
        Cell(r.points.toString(), COL, bold = true)
    }
}

@Composable
private fun Cell(text: String, width: Dp, bold: Boolean = false) {
    Text(
        text,
        modifier = Modifier.width(width),
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyMedium,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
    )
}
