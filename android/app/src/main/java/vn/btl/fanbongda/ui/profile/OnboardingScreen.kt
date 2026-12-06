@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.profile

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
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
import vn.btl.fanbongda.data.CompetitionInfo
import vn.btl.fanbongda.data.TeamRef
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.Routes
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.FollowButton
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.common.rememberFollowController

/** Mục 4: người dùng mới có thể chọn đội/giải yêu thích khi bắt đầu, nhưng được phép bỏ qua. */
class OnboardingViewModel(private val c: AppContainer) : ViewModel() {
    data class Data(val competitions: List<CompetitionInfo>, val teams: List<TeamRef>)

    private val _state = MutableStateFlow<UiState<Data>>(UiState.Loading)
    val state: StateFlow<UiState<Data>> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.football.competitions()) {
                is ApiResult.Err -> _state.value = UiState.Error(r.message, r.offline)
                is ApiResult.Ok -> {
                    val teams = linkedMapOf<Long, TeamRef>()
                    for (comp in r.data.items) {
                        (c.football.competition(comp.id) as? ApiResult.Ok)?.data?.teams?.forEach { teams[it.id] = it }
                    }
                    _state.value = UiState.Success(Data(r.data.items, teams.values.sortedBy { it.name }))
                }
            }
        }
    }

    fun finish(onDone: () -> Unit) {
        viewModelScope.launch {
            c.account.markOnboarded()
            onDone()
        }
    }
}

@Composable
fun OnboardingScreen(nav: Nav) {
    val vm = appViewModel { OnboardingViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val follows by LocalAppContainer.current.account.follows.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val follow = rememberFollowController(snackbar, nav)

    // Sau khi chọn xong: xin quyền thông báo (Android 13+) để nhận tin về các mục yêu thích
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        vm.finish { nav.finishOnboarding() }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = { TopAppBar(title = { Text("Chọn mục yêu thích") }) },
        bottomBar = {
            Surface(tonalElevation = 3.dp) {
                Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(
                        onClick = { vm.finish { nav.tab(Routes.MATCHES) } },
                        modifier = Modifier.weight(1f),
                    ) { Text("Bỏ qua") }
                    Button(
                        onClick = {
                            val count = follows.teams.size + follows.competitions.size
                            if (count > 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                vm.finish { nav.finishOnboarding() }
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) { Text("Xong") }
                }
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Text(
                "Theo dõi đội hoặc giải để nhận thông báo và xem nhanh các trận liên quan. Bạn có thể bỏ qua và chọn sau.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            when (val s = state) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::load)
                is UiState.Success -> LazyColumn(Modifier.fillMaxSize()) {
                    item { SectionTitle("Giải đấu") }
                    items(s.data.competitions, key = { "c${it.id}" }) { comp ->
                        ListItem(
                            leadingContent = { TeamCrest(comp.name, comp.logoUrl, size = 32.dp) },
                            headlineContent = { Text(comp.name) },
                            supportingContent = { comp.country?.let { Text(it) } },
                            trailingContent = { FollowButton(follow.isFollowingCompetition(comp.id)) { follow.toggleCompetition(comp.toRef()) } },
                        )
                    }
                    item { SectionTitle("Đội bóng") }
                    items(s.data.teams, key = { "t${it.id}" }) { t ->
                        ListItem(
                            leadingContent = { TeamCrest(t.name, t.logoUrl, size = 32.dp, shortName = t.shortName) },
                            headlineContent = { Text(t.name) },
                            trailingContent = { FollowButton(follow.isFollowingTeam(t.id)) { follow.toggleTeam(t) } },
                        )
                    }
                }
            }
        }
    }
}
