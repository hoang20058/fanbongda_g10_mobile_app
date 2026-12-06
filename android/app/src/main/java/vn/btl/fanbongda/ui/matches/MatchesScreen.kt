@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.matches

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import vn.btl.fanbongda.data.FixtureGroup
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ConnectionBanner
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FixtureRow
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.Fmt
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

@Composable
fun MatchesScreen(nav: Nav) {
    val vm = appViewModel { MatchesViewModel(it) }
    val date by vm.date.collectAsStateWithLifecycle()
    val anchor by vm.anchor.collectAsStateWithLifecycle()
    val filter by vm.filter.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val updatedAt by vm.updatedAt.collectAsStateWithLifecycle()
    val follows by vm.follows.collectAsStateWithLifecycle()
    var showPicker by rememberSaveable { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Trận đấu") },
                actions = {
                    IconButton(onClick = { showPicker = true }) { Icon(Icons.Filled.CalendarMonth, contentDescription = "Chọn ngày") }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            ConnectionBanner()
            DateStrip(selected = date, today = anchor, onSelect = vm::selectDate)
            FilterRow(selected = filter, onSelect = vm::selectFilter)
            HorizontalDivider()
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = vm::refresh, modifier = Modifier.fillMaxSize()) {
                when (val s = state) {
                    UiState.Loading -> LoadingView()
                    is UiState.Error -> ErrorView(s.message, onRetry = { vm.load() })
                    is UiState.Success -> if (s.data.isEmpty()) {
                        LazyColumn(Modifier.fillMaxSize()) {
                            item {
                                EmptyView(
                                    title = "Không có trận nào",
                                    message = if (filter == StatusFilter.ALL) "Ngày ${Fmt.shortDate(date)} không có trận thuộc các giải được hỗ trợ."
                                    else "Không có trận \"${filter.label.lowercase()}\" trong ngày này.",
                                )
                            }
                        }
                    } else {
                        FixtureGroups(
                            groups = s.data,
                            followedTeams = follows.teams.map { it.id }.toSet(),
                            followedCompetitions = follows.competitions.map { it.id }.toSet(),
                            updatedAt = updatedAt,
                            onFixture = { nav.match(it) },
                            onCompetition = { nav.competition(it) },
                        )
                    }
                }
            }
        }
    }

    if (showPicker) {
        val pickerState = rememberDatePickerState(
            initialSelectedDateMillis = date.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        )
        DatePickerDialog(
            onDismissRequest = { showPicker = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let { ms ->
                        vm.selectDate(Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate())
                    }
                    showPicker = false
                }) { Text("Chọn") }
            },
            dismissButton = { TextButton(onClick = { showPicker = false }) { Text("Hủy") } },
        ) {
            DatePicker(state = pickerState)
        }
    }
}

@Composable
private fun DateStrip(selected: LocalDate, today: LocalDate, onSelect: (LocalDate) -> Unit) {
    // Dải ±14 ngày quanh hôm nay; chọn ngày xa hơn bằng lịch thì dải dời theo ngày đó
    val base = if (kotlin.math.abs(selected.toEpochDay() - today.toEpochDay()) <= 14) today else selected
    val days = remember(base) { (-14..14).map { base.plusDays(it.toLong()) } }
    val selectedIndex = days.indexOf(selected).coerceAtLeast(0)
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = (selectedIndex - 2).coerceAtLeast(0))
    LaunchedEffect(selected, base) {
        val visible = listState.layoutInfo.visibleItemsInfo.map { it.index }
        if (selectedIndex !in visible.drop(1).dropLast(1)) listState.animateScrollToItem((selectedIndex - 2).coerceAtLeast(0))
    }
    LazyRow(
        state = listState,
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        items(days, key = { it.toString() }) { d ->
            val isSel = d == selected
            Surface(
                shape = MaterialTheme.shapes.medium,
                color = if (isSel) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                contentColor = if (isSel) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.clickable { onSelect(d) },
            ) {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        Fmt.dayLabel(d, today),
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium,
                    )
                }
            }
        }
    }
}

@Composable
private fun FilterRow(selected: StatusFilter, onSelect: (StatusFilter) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        StatusFilter.entries.forEach { f ->
            FilterChip(selected = f == selected, onClick = { onSelect(f) }, label = { Text(f.label) })
        }
    }
}

@Composable
private fun FixtureGroups(
    groups: List<FixtureGroup>,
    followedTeams: Set<Long>,
    followedCompetitions: Set<Long>,
    updatedAt: String?,
    onFixture: (Long) -> Unit,
    onCompetition: (Long) -> Unit,
) {
    val sections = remember(groups, followedTeams, followedCompetitions) {
        val teamFavorites = mutableListOf<FixtureGroup>()
        val competitionFavorites = mutableListOf<FixtureGroup>()
        val others = mutableListOf<FixtureGroup>()
        for (group in groups) {
            val (favoriteTeams, otherTeams) = group.fixtures.partition {
                it.home.id in followedTeams || it.away.id in followedTeams
            }
            if (favoriteTeams.isNotEmpty()) teamFavorites.add(group.copy(fixtures = favoriteTeams))
            if (otherTeams.isNotEmpty()) {
                val section = if (group.competition.id in followedCompetitions) competitionFavorites else others
                section.add(group.copy(fixtures = otherTeams))
            }
        }
        listOf(
            "Đội yêu thích" to teamFavorites,
            "Giải yêu thích" to competitionFavorites,
            "Các trận khác" to others,
        )
    }
    val hasPriorities = sections.dropLast(1).any { (_, groups) -> groups.isNotEmpty() }
    LazyColumn(Modifier.fillMaxSize()) {
        sections.forEachIndexed { index, (title, section) ->
            if (section.isEmpty()) return@forEachIndexed
            if (hasPriorities) {
                item(key = "priority-$index") {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(start = 16.dp, top = 12.dp, bottom = 2.dp),
                    )
                }
            }
            section.forEach { g ->
                item(key = "c-$index-${g.competition.id}") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable { onCompetition(g.competition.id) }
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TeamCrest(g.competition.name, g.competition.logoUrl, size = 22.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(g.competition.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            g.competition.country?.let {
                                Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
                items(g.fixtures, key = { it.id }) { f -> FixtureRow(f, onClick = { onFixture(f.id) }) }
                item(key = "d-$index-${g.competition.id}") { HorizontalDivider(Modifier.padding(top = 4.dp)) }
            }
        }
        item {
            Text(
                "Giờ hiển thị theo múi giờ thiết bị • Cập nhật ${Fmt.ageAgo(updatedAt)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(16.dp),
            )
        }
    }
}
