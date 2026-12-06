@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.player

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.PlayerClub
import vn.btl.fanbongda.data.PlayerDossier
import vn.btl.fanbongda.data.PlayerHistoryMatch
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.PlayerAvatar
import vn.btl.fanbongda.ui.common.RatingBadge
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.Fmt
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter

private val tabs = listOf("Hồ sơ", "Sự nghiệp", "Trận đấu", "Chuyển nhượng")

private data class HistoryState(
    val items: List<PlayerHistoryMatch> = emptyList(), val nextOffset: Int? = 0,
    val loading: Boolean = false, val error: String? = null, val loaded: Boolean = false, val source: String? = null,
)

private class PlayerDossierViewModel(private val id: Long, private val container: AppContainer) : ViewModel() {
    private val dossier = MutableStateFlow<UiState<PlayerDossier>>(UiState.Loading)
    val state = dossier.asStateFlow()
    private val matchHistory = MutableStateFlow(HistoryState())
    val history = matchHistory.asStateFlow()

    init { load() }

    fun load() {
        dossier.value = UiState.Loading
        viewModelScope.launch {
            dossier.value = when (val result = container.football.playerDossier(id)) {
                is ApiResult.Ok -> UiState.Success(result.data)
                is ApiResult.Err -> UiState.Error(result.message, result.offline)
            }
        }
    }

    fun moreMatches() {
        val previous = matchHistory.value
        val offset = previous.nextOffset ?: return
        if (previous.loading) return
        matchHistory.value = previous.copy(loading = true, error = null)
        viewModelScope.launch {
            matchHistory.value = when (val result = container.football.playerMatchHistory(id, offset, previous.source)) {
                is ApiResult.Ok -> previous.copy(items = (previous.items + result.data.items).distinctBy { it.id },
                    nextOffset = result.data.nextOffset, loaded = true, error = null, source = result.data.source)
                is ApiResult.Err -> previous.copy(error = result.message)
            }
        }
    }
}

@Composable
fun PlayerDossierScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "player-dossier-$id") { PlayerDossierViewModel(id, it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val history by vm.history.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(tab) { if (tab == 2 && !history.loaded) vm.moreMatches() }

    Scaffold(topBar = {
        TopAppBar(title = { Text("Hồ sơ cầu thủ") }, navigationIcon = {
            IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") }
        })
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            when (val display = state) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(display.message, onRetry = vm::load)
                is UiState.Success -> {
                    PlayerHeader(display.data)
                    ScrollableTabRow(selectedTabIndex = tab, edgePadding = 8.dp) {
                        tabs.forEachIndexed { index, title -> Tab(selected = tab == index, onClick = { tab = index }, text = { Text(title) }) }
                    }
                    when (tab) {
                        0 -> BioTab(display.data)
                        1 -> CareerTab(display.data)
                        2 -> MatchesTab(history, vm::moreMatches, nav::match)
                        3 -> TransfersTab(display.data)
                    }
                }
            }
        }
    }
}

@Composable
private fun PlayerHeader(d: PlayerDossier) {
    val p = d.player
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        PlayerAvatar(p.name, p.photoUrl, p.number, Modifier.size(64.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(p.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            val line = listOfNotNull(Fmt.position(p.position).takeIf { it.isNotBlank() }, p.nationality, p.number?.let { "Số áo $it" })
            if (line.isNotEmpty()) Secondary(line.joinToString(" • "))
            val club = d.bio?.currentClub ?: p.team?.let { PlayerClub(it.name, it.logoUrl) }
            if (club != null) Club(club)
        }
    }
}

@Composable
private fun BioTab(d: PlayerDossier) {
    val bio = d.bio
    val facts = listOfNotNull(
        bio?.birthDate?.let { "Ngày sinh" to calendarDate(it) },
        bio?.heightCm?.let { "Chiều cao" to "$it cm" }, bio?.weightKg?.let { "Cân nặng" to "$it kg" },
        bio?.preferredFoot?.let { "Chân thuận" to when (it.lowercase()) { "left" -> "Trái"; "right" -> "Phải"; "both" -> "Hai chân"; else -> it } },
        bio?.positions?.takeIf { it.isNotEmpty() }?.let { "Vị trí thi đấu" to it.joinToString(", ", transform = Fmt::position) },
        bio?.contractUntil?.let { "Hợp đồng đến" to calendarDate(it) },
        d.currentValueEur?.let { "Giá trị thị trường" to euros(it) },
        bio?.availability?.let { code -> when (code) {
            "injured" -> "Tình trạng" to "Chấn thương"
            "suspended" -> "Tình trạng" to "Treo giò"
            "doubtful" -> "Tình trạng" to "Chưa chắc ra sân"
            else -> null
        } },
        bio?.injuryReason?.let { "Lý do vắng mặt" to it },
        bio?.expectedReturn?.let { "Dự kiến trở lại" to calendarDate(it) },
    )
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        if (facts.isEmpty() && d.nationalRecord == null) item { EmptyView("Chưa có thông tin hồ sơ bổ sung") }
        items(facts) { (label, value) -> Fact(label, value) }
        d.nationalRecord?.let { record ->
            item { SectionTitle("Đội tuyển quốc gia") }
            bio?.nationalClub?.let { team -> item { Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { Club(team) } } }
            record.caps?.let { item { Fact("Lần ra sân có thống kê", it.toString()) } }
            record.goals?.let { item { Fact("Bàn thắng", it.toString()) } }
            record.lastAppearance?.let { item { Fact("Lần ra sân gần nhất", calendarDate(it)) } }
        }
        d.source?.let { item { SourceLabel(it) } }
    }
}

@Composable
private fun CareerTab(d: PlayerDossier) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        if (d.career.isEmpty()) item { EmptyView("Chưa có thống kê sự nghiệp theo mùa") }
        items(d.career) { s ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(listOfNotNull(s.year?.let { "Mùa $it" }, s.competition).joinToString(" • ").ifBlank { "Mùa giải #${s.seasonId}" },
                    style = MaterialTheme.typography.titleSmall)
                s.club?.let { Club(it) }
                Numbers(s.matches?.let { "$it trận" }, s.minutes?.let { "$it phút" }, s.goals?.let { "$it bàn" },
                    s.assists?.let { "$it kiến tạo" }, s.rating?.let { "TB ${Fmt.rating(it)}" })
            }
            HorizontalDivider()
        }
        if (d.career.isNotEmpty()) item { SourceLabel("${d.source ?: "Nguồn dữ liệu"} • Các trận có thống kê cầu thủ") }
    }
}

@Composable
private fun MatchesTab(history: HistoryState, more: () -> Unit, onFixture: (Long) -> Unit) {
    if (!history.loaded && history.loading) { LoadingView(); return }
    if (!history.loaded && history.error != null) { ErrorView(history.error, onRetry = more); return }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        if (history.loaded && history.items.isEmpty() && history.nextOffset == null) item { EmptyView("Chưa có lịch sử thi đấu") }
        items(history.items, key = { it.id }) { m ->
            val action = m.fixtureId?.let { id -> Modifier.clickable { onFixture(id) } } ?: Modifier
            Row(Modifier.fillMaxWidth().then(action).padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val title = if (m.home != null && m.away != null) "${m.home.name} ${m.homeGoals ?: "–"} – ${m.awayGoals ?: "–"} ${m.away.name}" else "Trận có thống kê"
                    Text(title, style = MaterialTheme.typography.titleSmall)
                    Numbers(m.kickoffAt?.let(::calendarDate), m.competition, m.minutes?.let { "$it phút" },
                        m.goals?.let { "$it bàn" }, m.assists?.let { "$it kiến tạo" },
                        m.yellow?.takeIf { it > 0 }?.let { "$it thẻ vàng" }, m.red?.takeIf { it > 0 }?.let { "$it thẻ đỏ" })
                }
                m.rating?.let { RatingBadge(it) }
            }
            HorizontalDivider()
        }
        history.error?.let { item { Secondary(it, Modifier.padding(16.dp)) } }
        if (history.nextOffset != null) item {
            TextButton(onClick = more, enabled = !history.loading, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text(if (history.loading) "Đang tải…" else if (history.error != null) "Thử lại" else "Xem thêm trận")
            }
        }
        if (history.items.isNotEmpty()) item { SourceLabel(if (history.source == "bsd") "Bzzoiro Sports Data" else "Dữ liệu đã đồng bộ") }
    }
}

@Composable
private fun TransfersTab(d: PlayerDossier) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { SectionTitle("Lịch sử chuyển nhượng") }
        if (d.transfers.isEmpty()) item { EmptyView("Chưa có lịch sử chuyển nhượng") }
        items(d.transfers, key = { it.id }) { move ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                move.date?.let { Secondary(calendarDate(it)) }
                Text("${move.from?.name ?: "—"} → ${move.to?.name ?: "—"}", style = MaterialTheme.typography.titleSmall)
                val fee = move.feeEur?.let(::euros) ?: transferLabel(move.feeDescription)
                Secondary(fee)
            }
            HorizontalDivider()
        }
        item { SectionTitle("Giá trị thị trường") }
        d.currentValueEur?.let { item { Fact("Định giá hiện tại", euros(it)) } }
        if (d.values.isEmpty()) item { EmptyView("Chưa có lịch sử định giá") }
        items(d.values) { point -> Fact(calendarDate(point.date), euros(point.valueEur)) }
        d.source?.let { item { SourceLabel(it) } }
    }
}

@Composable
private fun Club(club: PlayerClub) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        TeamCrest(club.name, club.logoUrl, size = 22.dp)
        Text(club.name, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 9.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Secondary(label, Modifier.weight(1f))
        Text(value, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun Numbers(vararg values: String?) {
    val text = values.filterNotNull().joinToString(" • ")
    if (text.isNotBlank()) Secondary(text)
}

@Composable
private fun Secondary(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun SourceLabel(source: String) { Secondary(source, Modifier.padding(16.dp)) }

private fun calendarDate(value: String): String = Fmt.localDate(value)?.format(DateTimeFormatter.ofPattern("dd/MM/yyyy"))
    ?: runCatching { LocalDate.parse(value).format(DateTimeFormatter.ofPattern("dd/MM/yyyy")) }.getOrDefault(value)

private fun euros(value: Long) = "${NumberFormat.getIntegerInstance(Fmt.vi).format(value)} €"

private fun transferLabel(value: String?): String = when (value?.trim()?.lowercase()) {
    null, "", "undisclosed", "unknown", "?" -> "Chưa công bố phí"
    "free", "free transfer" -> "Chuyển nhượng tự do"
    "loan", "on loan" -> "Cho mượn"
    "end of loan", "loan return", "return from loan" -> "Trở về sau khi cho mượn"
    else -> value
}
