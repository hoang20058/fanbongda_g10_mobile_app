package vn.btl.fanbongda.ui.match

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.AnalysisResponse
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.FixtureAbsencesResponse
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.FixturePlayersResponse
import vn.btl.fanbongda.data.H2HResponse
import vn.btl.fanbongda.data.LiveSocket
import vn.btl.fanbongda.data.StandingsResponse
import vn.btl.fanbongda.ui.common.UiState

/**
 * FR06 — chi tiết trận tự cập nhật khi có dữ liệu mới, không cần người dùng tải lại.
 * WebSocket báo "có phiên bản mới" → tải snapshot qua REST (luôn nhất quán, kể cả khi đã lỡ nhiều bản).
 * Nếu WebSocket đang mất kết nối mà trận đang diễn ra → hỏi lại định kỳ làm phương án dự phòng.
 */
class MatchDetailViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val owner = "match-$id"

    private val _detail = MutableStateFlow<UiState<FixtureDetail>>(UiState.Loading)
    val detail: StateFlow<UiState<FixtureDetail>> = _detail.asStateFlow()

    private val _h2h = MutableStateFlow<UiState<H2HResponse>>(UiState.Loading)
    val h2h: StateFlow<UiState<H2HResponse>> = _h2h.asStateFlow()

    private val _analysis = MutableStateFlow<UiState<AnalysisResponse>>(UiState.Loading)
    val analysis: StateFlow<UiState<AnalysisResponse>> = _analysis.asStateFlow()

    /** FR09: thống kê và điểm cầu thủ của trận (hiển thị trong tab Đội hình). */
    private val _players = MutableStateFlow<FixturePlayersResponse?>(null)
    val players: StateFlow<FixturePlayersResponse?> = _players.asStateFlow()

    private val _absences = MutableStateFlow<UiState<FixtureAbsencesResponse>>(UiState.Loading)
    val absences: StateFlow<UiState<FixtureAbsencesResponse>> = _absences.asStateFlow()
    private val _standings = MutableStateFlow<UiState<StandingsResponse>>(UiState.Loading)
    val standings = _standings.asStateFlow()

    private var detailJob: Job? = null
    private var playersJob: Job? = null
    private var absencesJob: Job? = null
    private var standingsJob: Job? = null
    private var reloadQueued = false
    private var lastStatusGroup: String? = null

    init {
        c.liveSocket.setInterest(owner, setOf(id))
        loadDetail()
        loadH2H()
        loadAnalysis()

        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { upd ->
                if (upd.id != id) return@collect
                val current = (_detail.value as? UiState.Success)?.data?.dataVersion ?: -1
                if (upd.version > current) loadDetail(silent = true)
            }
        }
        viewModelScope.launch {
            c.liveSocket.analysisReady.collect { if (it == id) loadAnalysis(silent = true) }
        }
        viewModelScope.launch {
            c.liveSocket.reconnected.collect {
                loadDetail(silent = true)
                loadAnalysis(silent = true)
            }
        }
        // Dự phòng khi mất WebSocket: hỏi lại mỗi 15 giây nếu trận đang diễn ra
        viewModelScope.launch {
            while (true) {
                delay(15_000)
                val live = (_detail.value as? UiState.Success)?.data?.fixture?.status?.isLive == true
                if (live && c.liveSocket.state.value != LiveSocket.State.CONNECTED) loadDetail(silent = true)
            }
        }
    }

    fun retry() {
        loadDetail()
        loadH2H()
        loadAnalysis()
    }

    fun loadDetail(silent: Boolean = false) {
        if (detailJob?.isActive == true) {
            reloadQueued = true
            return
        }
        if (!silent) _detail.value = UiState.Loading
        detailJob = viewModelScope.launch {
            do {
                reloadQueued = false
                when (val r = c.football.fixture(id)) {
                    is ApiResult.Ok -> {
                        val prevGroup = lastStatusGroup
                        val status = r.data.fixture.status
                        if (prevGroup == "scheduled" && !status.isScheduled) _players.value = null
                        _detail.value = UiState.Success(r.data)
                        if (r.data.lineups.available || !r.data.fixture.status.isScheduled) loadPlayers()
                        lastStatusGroup = r.data.fixture.status.group
                        // Vừa kết thúc trận → làm mới đối đầu/phong độ
                        if (prevGroup != null && prevGroup != lastStatusGroup) loadH2H(silent = true)
                    }
                    is ApiResult.Err -> if (_detail.value !is UiState.Success) _detail.value = UiState.Error(r.message, r.offline)
                }
            } while (reloadQueued)
        }
    }

    private fun loadPlayers() {
        playersJob?.cancel()
        playersJob = viewModelScope.launch {
            (c.football.fixturePlayers(id) as? ApiResult.Ok)?.let { _players.value = it.data }
        }
    }

    fun loadStandings(silent: Boolean = false) {
        if (standingsJob?.isActive == true) return
        if (!silent) _standings.value = UiState.Loading
        standingsJob = viewModelScope.launch {
            when (val result = c.football.fixtureStandings(id)) {
                is ApiResult.Ok -> _standings.value = UiState.Success(result.data)
                is ApiResult.Err -> if (_standings.value !is UiState.Success) _standings.value = UiState.Error(result.message, result.offline)
            }
        }
    }

    fun refreshStandingsWhileActive() {
        val table = (_standings.value as? UiState.Success)?.data
        val isLive = (_detail.value as? UiState.Success)?.data?.fixture?.status?.isLive == true
        if (isLive || table?.liveUpdates == true) loadStandings(silent = true)
    }

    fun loadAbsences() {
        if (absencesJob?.isActive == true) return
        absencesJob = viewModelScope.launch {
            _absences.value = UiState.Loading
            _absences.value = when (val result = c.football.fixtureAbsences(id)) {
                is ApiResult.Ok -> UiState.Success(result.data)
                is ApiResult.Err -> UiState.Error(result.message, result.offline)
            }
        }
    }

    fun loadH2H(silent: Boolean = false) {
        if (!silent) _h2h.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.football.headToHead(id)) {
                is ApiResult.Ok -> _h2h.value = UiState.Success(r.data)
                is ApiResult.Err -> if (_h2h.value !is UiState.Success) _h2h.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    fun loadAnalysis(silent: Boolean = false) {
        if (!silent) _analysis.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.football.analysis(id)) {
                is ApiResult.Ok -> _analysis.value = UiState.Success(r.data)
                is ApiResult.Err -> if (_analysis.value !is UiState.Success) _analysis.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    override fun onCleared() {
        c.liveSocket.clearInterest(owner)
    }
}
