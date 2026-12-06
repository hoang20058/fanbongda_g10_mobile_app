@file:OptIn(ExperimentalMaterial3Api::class, FlowPreview::class)

package vn.btl.fanbongda.ui.explore

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.CompetitionInfo
import vn.btl.fanbongda.data.SearchResponse
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.DataModeBanner
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.PlayerListItem
import vn.btl.fanbongda.ui.common.UiState

/** FR05: tìm đội bóng, giải đấu và cầu thủ (P1) trong phạm vi dữ liệu hỗ trợ; khi chưa gõ thì liệt kê các giải hỗ trợ. */
class ExploreViewModel(private val c: AppContainer) : ViewModel() {
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()

    private val _results = MutableStateFlow<UiState<SearchResponse>?>(null)
    val results: StateFlow<UiState<SearchResponse>?> = _results.asStateFlow()

    private val _competitions = MutableStateFlow<UiState<List<CompetitionInfo>>>(UiState.Loading)
    val competitions: StateFlow<UiState<List<CompetitionInfo>>> = _competitions.asStateFlow()

    init {
        loadCompetitions()
        viewModelScope.launch {
            _query.debounce(350).distinctUntilChanged().collectLatest { q -> search(q) }
        }
    }

    private suspend fun search(q: String) {
        val t = q.trim()
        if (t.length < 2) {
            _results.value = null
            return
        }
        _results.value = UiState.Loading
        _results.value = when (val r = c.football.search(t)) {
            is ApiResult.Ok -> UiState.Success(r.data)
            is ApiResult.Err -> UiState.Error(r.message, r.offline)
        }
    }

    fun retrySearch() {
        viewModelScope.launch { search(_query.value) }
    }

    fun setQuery(q: String) {
        _query.value = q
    }

    fun loadCompetitions() {
        _competitions.value = UiState.Loading
        viewModelScope.launch {
            _competitions.value = when (val r = c.football.competitions()) {
                is ApiResult.Ok -> UiState.Success(r.data.items)
                is ApiResult.Err -> UiState.Error(r.message, r.offline)
            }
        }
    }
}

@Composable
fun ExploreScreen(nav: Nav) {
    val vm = appViewModel { ExploreViewModel(it) }
    val query by vm.query.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()
    val comps by vm.competitions.collectAsStateWithLifecycle()

    Scaffold(topBar = { TopAppBar(title = { Text("Khám phá") }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            DataModeBanner()
            OutlinedTextField(
                value = query,
                onValueChange = vm::setQuery,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                placeholder = { Text("Tìm đội bóng, giải đấu, cầu thủ…") },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) IconButton(onClick = { vm.setQuery("") }) { Icon(Icons.Filled.Close, contentDescription = "Xóa") }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                supportingText = { if (query.isNotBlank() && query.trim().length < 2) Text("Nhập ít nhất 2 ký tự") },
            )
            when (val r = results) {
                null -> BrowseCompetitions(comps, onRetry = vm::loadCompetitions, onOpen = { nav.competition(it) })
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(r.message, onRetry = vm::retrySearch)
                is UiState.Success -> SearchResults(r.data, onTeam = { nav.team(it) }, onCompetition = { nav.competition(it) }, onPlayer = { nav.player(it) })
            }
        }
    }
}

@Composable
private fun BrowseCompetitions(state: UiState<List<CompetitionInfo>>, onRetry: () -> Unit, onOpen: (Long) -> Unit) {
    when (state) {
        UiState.Loading -> LoadingView()
        is UiState.Error -> ErrorView(state.message, onRetry)
        is UiState.Success -> LazyColumn(Modifier.fillMaxSize()) {
            item { SectionTitle("Giải đấu được hỗ trợ") }
            if (state.data.isEmpty()) item { EmptyView("Chưa có giải đấu nào được hỗ trợ") }
            items(state.data, key = { it.id }) { c ->
                ListItem(
                    modifier = Modifier.clickable { onOpen(c.id) },
                    leadingContent = { TeamCrest(c.name, c.logoUrl, size = 36.dp) },
                    headlineContent = { Text(c.name) },
                    supportingContent = {
                        Text(listOfNotNull(c.country, if (c.type == "cup") "Cúp" else "Vô địch", c.season?.let { "Mùa ${it.label}" }).joinToString(" • "))
                    },
                )
            }
        }
    }
}

@Composable
private fun SearchResults(r: SearchResponse, onTeam: (Long) -> Unit, onCompetition: (Long) -> Unit, onPlayer: (Long) -> Unit) {
    if (r.teams.isEmpty() && r.competitions.isEmpty() && r.players.isEmpty()) {
        EmptyView(
            title = "Không tìm thấy kết quả cho “${r.query}”",
            message = "Ứng dụng chỉ tìm trong các giải đấu, đội bóng và cầu thủ được hỗ trợ.",
        )
        return
    }
    LazyColumn(Modifier.fillMaxSize()) {
        if (r.teams.isNotEmpty()) {
            item { SectionTitle("Đội bóng") }
            items(r.teams, key = { "t${it.id}" }) { t ->
                ListItem(
                    modifier = Modifier.clickable { onTeam(t.id) },
                    leadingContent = { TeamCrest(t.name, t.logoUrl, size = 36.dp, shortName = t.shortName) },
                    headlineContent = { Text(t.name) },
                    supportingContent = { t.country?.let { Text(it) } },
                )
            }
        }
        if (r.players.isNotEmpty()) {
            item { SectionTitle("Cầu thủ") }
            items(r.players, key = { "p${it.id}" }) { p ->
                PlayerListItem(p.name, p.number, p.position, p.photoUrl, teamName = p.teamName, onClick = { onPlayer(p.id) })
            }
        }
        if (r.competitions.isNotEmpty()) {
            item { SectionTitle("Giải đấu") }
            items(r.competitions, key = { "c${it.id}" }) { c ->
                ListItem(
                    modifier = Modifier.clickable { onCompetition(c.id) },
                    leadingContent = { TeamCrest(c.name, c.logoUrl, size = 36.dp) },
                    headlineContent = { Text(c.name) },
                    supportingContent = { Text(listOfNotNull(c.country, if (c.type == "cup") "Cúp" else "Vô địch").joinToString(" • ")) },
                )
            }
        }
    }
}
