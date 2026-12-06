@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.player

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import vn.btl.fanbongda.data.PlayerMatch
import vn.btl.fanbongda.data.PlayerProfileResponse
import vn.btl.fanbongda.data.PlayerSeasonStat
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FollowButton
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.RatingBadge
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.PlayerAvatar
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.common.rememberFollowController
import vn.btl.fanbongda.ui.util.Fmt

/** FR09 — trang cầu thủ: thông tin cơ bản, thống kê mùa, các trận gần đây kèm điểm của nguồn. */
class PlayerViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _state = MutableStateFlow<UiState<PlayerProfileResponse>>(UiState.Loading)
    val state: StateFlow<UiState<PlayerProfileResponse>> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.value = UiState.Loading
        viewModelScope.launch {
            _state.value = when (val r = c.football.player(id)) {
                is ApiResult.Ok -> UiState.Success(r.data)
                is ApiResult.Err -> UiState.Error(r.message, r.offline)
            }
        }
    }
}

@Composable
fun PlayerScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "player-$id") { PlayerViewModel(id, it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val follow = rememberFollowController(snackbar, nav)

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            val p = (state as? UiState.Success)?.data?.player
            TopAppBar(
                title = { Text(p?.name ?: "Cầu thủ") },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
                actions = { if (p != null) FollowButton(follow.isFollowingPlayer(p.id)) { follow.togglePlayer(p.toRef()) } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            when (val s = state) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::load)
                is UiState.Success -> PlayerContent(s.data, onTeam = nav::team, onFixture = nav::match, onProfile = { nav.playerDossier(id) })
            }
        }
    }
}

@Composable
private fun PlayerContent(d: PlayerProfileResponse, onTeam: (Long) -> Unit, onFixture: (Long) -> Unit, onProfile: () -> Unit) {
    val p = d.player
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                PlayerAvatar(p.name, p.photoUrl, p.number, Modifier.size(64.dp).clickable(onClickLabel = "Xem hồ sơ cầu thủ", onClick = onProfile))
                Spacer(Modifier.width(16.dp))
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(p.name, Modifier.clickable(onClickLabel = "Xem hồ sơ cầu thủ", onClick = onProfile), style = MaterialTheme.typography.titleLarge)
                    Text(
                        listOfNotNull(
                            Fmt.position(p.position).ifBlank { null },
                            p.number?.let { "Số áo $it" },
                            p.age?.let { "$it tuổi" },
                            p.nationality,
                        ).joinToString(" • "),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    p.team?.let { t ->
                        Row(Modifier.clickable { onTeam(t.id) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            TeamCrest(t.name, t.logoUrl, size = 20.dp, shortName = t.shortName)
                            Spacer(Modifier.width(6.dp))
                            Text(t.name, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
        }
        item { TextButton(onClick = onProfile, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Xem hồ sơ chi tiết") } }

        item { SectionTitle("Thống kê mùa giải") }
        if (d.season.isEmpty()) {
            item { EmptyView("Chưa có thống kê mùa", "Nguồn chưa cung cấp thống kê cầu thủ cho các trận đã đồng bộ.") }
        } else {
            items(d.season, key = { "s${it.competitionId}" }) { SeasonCard(it) }
            item {
                Text(d.seasonScope, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp))
            }
        }

        item { SectionTitle("Trận gần đây") }
        if (d.matches.isEmpty()) item { EmptyView("Chưa có trận nào có thống kê của cầu thủ") }
        items(d.matches, key = { "m${it.fixture.id}" }) { MatchLine(it, onFixture) }
    }
}

@Composable
private fun SeasonCard(s: PlayerSeasonStat) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("${s.competitionName}${s.season?.let { " • Mùa $it" } ?: ""}", style = MaterialTheme.typography.titleMedium)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Stat("Trận", "${s.appearances}")
                Stat("Đá chính", "${s.starts}")
                Stat("Phút", "${s.minutes}")
                Stat("Bàn", s.goals?.toString() ?: "—")
                Stat("Kiến tạo", s.assists?.toString() ?: "—")
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Điểm trung bình: ", style = MaterialTheme.typography.bodyMedium)
                if (s.avgRating != null) {
                    RatingBadge(s.avgRating)
                    Text(
                        "  (${s.ratedMatches} trận có điểm • nguồn: ${s.ratingSource ?: "nhà cung cấp"})",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text("Chưa có điểm (nguồn không chấm điểm)", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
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
private fun MatchLine(m: PlayerMatch, onFixture: (Long) -> Unit) {
    val f = m.fixture
    val s = m.stats
    Row(Modifier.fillMaxWidth().clickable { onFixture(f.id) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("${f.home.name} ${f.score.home ?: "-"} - ${f.score.away ?: "-"} ${f.away.name}", style = MaterialTheme.typography.bodyMedium)
            Text(
                listOfNotNull(
                    Fmt.shortDateOf(f.kickoffAt),
                    s.minutes?.let { "$it phút" },
                    s.goals?.takeIf { it > 0 }?.let { "$it bàn" },
                    s.assists?.takeIf { it > 0 }?.let { "$it kiến tạo" },
                    s.yellow?.takeIf { it > 0 }?.let { "thẻ vàng" },
                    s.red?.takeIf { it > 0 }?.let { "thẻ đỏ" },
                ).joinToString(" • "),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (s.rating != null) RatingBadge(s.rating) else Text("—", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
