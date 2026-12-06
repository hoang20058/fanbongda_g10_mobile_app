@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.TeamRef
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ConnectionBanner
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.common.WarningStrip
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.Fmt

// Thảo luận và Dự đoán: P1; "Sân đấu": P2 (FR19/FR20); "Đánh giá": Notion mục 6
private val TABS = listOf("Tổng quan", "Diễn biến", "Sân đấu", "Thống kê", "Đội hình", "BXH", "Phân tích", "Thảo luận", "Dự đoán", "Đánh giá")

@Composable
fun MatchDetailScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "match-$id") { MatchDetailViewModel(id, it) }
    val state by vm.detail.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var playbackOpen by rememberSaveable(id) { mutableStateOf(false) }
    BackHandler(enabled = playbackOpen) { playbackOpen = false }

    Scaffold(
        topBar = {
            val d = (state as? UiState.Success)?.data
            TopAppBar(
                title = {
                    Column {
                        Text(d?.fixture?.competition?.name ?: "Chi tiết trận", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        d?.fixture?.round?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = { if (playbackOpen) playbackOpen = false else nav.back() }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại")
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            if (!playbackOpen) ConnectionBanner()
            when (val s = state) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::retry)
                is UiState.Success -> {
                    val d = s.data
                    if (playbackOpen && d.canPlayArchive()) {
                        ArchivedMatchPlayback(d, onExit = { playbackOpen = false }, onTeam = { nav.team(it) })
                        return@Column
                    }
                    if (d.stale) {
                        WarningStrip(
                            if (d.staleReason == "quota") "Nguồn dữ liệu tạm hết hạn mức — đang hiển thị dữ liệu đã lưu lúc ${Fmt.timeWithSeconds(d.syncedAt)}."
                            else "Chưa nhận được cập nhật mới từ nguồn kể từ ${Fmt.timeWithSeconds(d.syncedAt)}.",
                        )
                    }
                    MatchHeader(d, onTeam = { nav.team(it) })
                    ScrollableTabRow(selectedTabIndex = tab, edgePadding = 8.dp) {
                        TABS.forEachIndexed { i, title ->
                            Tab(selected = tab == i, onClick = { tab = i }, text = { Text(title) })
                        }
                    }
                    Column(Modifier.weight(1f)) {
                        when (tab) {
                            0 -> OverviewTab(d, vm, onFixture = { nav.match(it) })
                            1 -> Column(Modifier.fillMaxSize()) {
                                if (d.canPlayArchive()) {
                                    TextButton(onClick = { playbackOpen = true }, modifier = Modifier.padding(horizontal = 12.dp)) {
                                        Text("Phát lại trận thật")
                                    }
                                }
                                Column(Modifier.weight(1f)) { TimelineTab(d) }
                            }
                            2 -> PitchTab(d)
                            3 -> StatsTab(d)
                            4 -> LineupsTab(d, vm, onPlayer = { nav.player(it) })
                            5 -> MatchStandingsTab(d, vm, onTeam = { nav.team(it) })
                            6 -> AnalysisTab(d, vm)
                            7 -> DiscussionTab(d, onLogin = { nav.login() })
                            8 -> PredictionTab(d, onLogin = { nav.login() })
                            else -> ReviewsTab(d, onLogin = { nav.login() })
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun MatchHeader(d: FixtureDetail, onTeam: (Long) -> Unit, playback: Boolean = false) {
    val f = d.fixture
    val fan = LocalFanColors.current
    val showScore = f.status.isLive || f.status.isFinished
    val scoreText = if (showScore) "${f.score.home ?: "-"} - ${f.score.away ?: "-"}" else Fmt.time(f.kickoffAt)
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HeaderTeam(f.home, Modifier.weight(1f), onTeam)
                Column(Modifier.width(120.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        scoreText,
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.semantics {
                            contentDescription = when {
                                showScore && f.score.home != null && f.score.away != null ->
                                    "Tỉ số ${f.home.name} ${f.score.home}, ${f.away.name} ${f.score.away}"
                                showScore -> "Chưa có tỉ số"
                                else -> "Bắt đầu lúc $scoreText"
                            }
                        },
                    )
                    val statusText = when {
                        f.status.isLive && f.status.code != "HT" && f.status.elapsed != null -> "${Fmt.statusLabel(f.status)} • ${Fmt.minute(f.status.elapsed, f.status.extra)}"
                        else -> Fmt.statusLabel(f.status)
                    }
                    Text(
                        statusText,
                        style = MaterialTheme.typography.labelLarge,
                        color = if (f.status.isLive) fan.live else MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                    if (f.score.htHome != null && f.score.htAway != null && (f.status.isFinished || f.status.code == "2H")) {
                        Text("Hiệp 1: ${f.score.htHome}-${f.score.htAway}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                HeaderTeam(f.away, Modifier.weight(1f), onTeam)
            }
            Text(
                (if (playback) "Trận gốc · " else "") + "${Fmt.shortDateOf(f.kickoffAt)} • ${Fmt.time(f.kickoffAt)}" + (f.venue.name?.let { " • $it" } ?: ""),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 8.dp),
                textAlign = TextAlign.Center,
            )
            // FR06: hiển thị thời điểm cập nhật gần nhất
            if (!playback) Text(
                "Cập nhật lúc ${Fmt.timeWithSeconds(d.syncedAt)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun HeaderTeam(t: TeamRef, modifier: Modifier, onTeam: (Long) -> Unit) {
    Column(
        modifier.clickable { onTeam(t.id) }.padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        TeamCrest(t.name, t.logoUrl, size = 48.dp, shortName = t.shortName)
        Text(t.name, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
