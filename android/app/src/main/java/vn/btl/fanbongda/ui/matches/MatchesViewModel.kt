package vn.btl.fanbongda.ui.matches

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.FixtureGroup
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.Fmt
import java.time.LocalDate

enum class StatusFilter(val api: String, val label: String) {
    ALL("all", "Tất cả"),
    LIVE("live", "Đang diễn ra"),
    UPCOMING("upcoming", "Sắp diễn ra"),
    FINISHED("finished", "Đã kết thúc"),
    POSTPONED("postponed_cancelled", "Hoãn / Hủy"),
}

/** FR04: danh sách trận theo ngày, giải đấu và trạng thái; tự cập nhật qua WebSocket. */
class MatchesViewModel(private val c: AppContainer) : ViewModel() {
    private val owner = "matches"
    val follows = c.account.follows

    private val _anchor = MutableStateFlow(archiveDate() ?: LocalDate.now(Fmt.zone()))
    val anchor: StateFlow<LocalDate> = _anchor.asStateFlow()

    private val _date = MutableStateFlow(_anchor.value)
    val date: StateFlow<LocalDate> = _date.asStateFlow()

    private val _filter = MutableStateFlow(StatusFilter.ALL)
    val filter: StateFlow<StatusFilter> = _filter.asStateFlow()

    private val _state = MutableStateFlow<UiState<List<FixtureGroup>>>(UiState.Loading)
    val state: StateFlow<UiState<List<FixtureGroup>>> = _state.asStateFlow()

    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    private val _updatedAt = MutableStateFlow<String?>(null)
    val updatedAt: StateFlow<String?> = _updatedAt.asStateFlow()

    private var loadJob: Job? = null
    private var followsAnchor = true
    private val demoStatuses = mutableMapOf<Long, String>()

    init {
        load()
        viewModelScope.launch {
            c.football.meta.collect {
                val day = archiveDate() ?: LocalDate.now(Fmt.zone())
                _anchor.value = day
                if (followsAnchor && _date.value != day) {
                    _date.value = day
                    load()
                }
            }
        }
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { upd ->
                val cur = _state.value as? UiState.Success ?: return@collect
                val demo = c.football.meta.value?.archiveDemo
                if (demo != null && _filter.value != StatusFilter.ALL &&
                    Fmt.parse(upd.kickoffAt)?.atZone(Fmt.zone())?.toLocalDate() == _date.value &&
                    demoStatuses.put(upd.id, upd.status.group) != upd.status.group
                ) {
                    load(silent = true)
                    return@collect
                }
                val groups = cur.data.map { g ->
                    if (g.fixtures.none { it.id == upd.id }) g
                    else g.copy(fixtures = g.fixtures.map { if (it.id == upd.id && upd.version >= it.version) upd else it })
                }
                _state.value = UiState.Success(groups)
                _updatedAt.value = upd.syncedAt ?: _updatedAt.value
            }
        }
        // Kết nối lại sau khi mất mạng → tải snapshot mới để bù cập nhật đã lỡ (NFR03)
        viewModelScope.launch { c.liveSocket.reconnected.collect {
            c.football.loadMeta()
            load(silent = true)
        } }
    }

    fun selectDate(d: LocalDate) {
        followsAnchor = d == _anchor.value
        if (d == _date.value) return
        _date.value = d
        load()
    }

    fun selectFilter(f: StatusFilter) {
        if (f == _filter.value) return
        _filter.value = f
        load()
    }

    fun refresh() {
        _refreshing.value = true
        viewModelScope.launch { c.football.loadMeta() }
        load(silent = true)
    }

    private fun archiveDate(): LocalDate? {
        val meta = c.football.meta.value
        return Fmt.parse(meta?.archiveDemo?.now ?: meta?.archivedCalendar?.anchorAt)?.atZone(Fmt.zone())?.toLocalDate()
    }

    fun load(silent: Boolean = false) {
        loadJob?.cancel()
        if (!silent || _state.value !is UiState.Success) _state.value = UiState.Loading
        val day = _date.value
        val zone = Fmt.zone()
        val from = day.atStartOfDay(zone).toInstant()
        val to = day.plusDays(1).atStartOfDay(zone).toInstant()
        loadJob = viewModelScope.launch {
            when (val r = c.football.fixtures(from, to, _filter.value.api)) {
                is ApiResult.Ok -> {
                    _state.value = UiState.Success(r.data.groups)
                    _updatedAt.value = r.data.generatedAt
                    c.liveSocket.setInterest(owner, r.data.groups.flatMap { g -> g.fixtures.map { it.id } }.toSet())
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
