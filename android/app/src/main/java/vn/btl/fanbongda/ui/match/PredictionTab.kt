@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.PredictionState
import vn.btl.fanbongda.data.VoteCandidate
import vn.btl.fanbongda.data.VotesResponse
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.Fmt
import vn.btl.fanbongda.ui.common.PlayerListItem

/**
 * FR16 — dự đoán tỉ số (khóa theo giờ máy chủ); FR17 — bình chọn cầu thủ được cộng đồng yêu thích.
 * Điểm: đúng tỉ số 3, đúng kết quả 1, sai 0 — tính theo tỉ số sau 90 phút + bù giờ (BR05).
 */
class PredictionViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _prediction = MutableStateFlow<UiState<PredictionState>>(UiState.Loading)
    val prediction: StateFlow<UiState<PredictionState>> = _prediction.asStateFlow()

    private val _votes = MutableStateFlow<UiState<VotesResponse>>(UiState.Loading)
    val votes: StateFlow<UiState<VotesResponse>> = _votes.asStateFlow()

    private val _home = MutableStateFlow(0)
    val home: StateFlow<Int> = _home.asStateFlow()
    private val _away = MutableStateFlow(0)
    val away: StateFlow<Int> = _away.asStateFlow()

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice.asStateFlow()

    private var lastStatus: String? = null

    init {
        loadPrediction()
        loadVotes()
        // Trận chuyển trạng thái (bắt đầu/kết thúc/sửa kết quả) → tải lại khóa dự đoán, điểm và bình chọn
        viewModelScope.launch {
            c.liveSocket.fixtureUpdates.collect { upd ->
                if (upd.id != id) return@collect
                val status = "${upd.status.code}|${upd.score.ftHome}|${upd.score.ftAway}"
                if (status != lastStatus) {
                    lastStatus = status
                    loadPrediction(silent = true)
                    loadVotes(silent = true)
                }
            }
        }
        viewModelScope.launch { c.liveSocket.votesUpdated.collect { if (it == id) loadVotes(silent = true) } }
        viewModelScope.launch { c.liveSocket.reconnected.collect { loadPrediction(silent = true); loadVotes(silent = true) } }
    }

    fun loadPrediction(silent: Boolean = false) {
        if (!silent) _prediction.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.football.prediction(id)) {
                is ApiResult.Ok -> {
                    val first = _prediction.value !is UiState.Success
                    _prediction.value = UiState.Success(r.data)
                    r.data.mine?.let { if (first) { _home.value = it.homeGoals; _away.value = it.awayGoals } }
                }
                is ApiResult.Err -> if (_prediction.value !is UiState.Success) _prediction.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    fun loadVotes(silent: Boolean = false) {
        if (!silent) _votes.value = UiState.Loading
        viewModelScope.launch {
            when (val r = c.football.votes(id)) {
                is ApiResult.Ok -> _votes.value = UiState.Success(r.data)
                is ApiResult.Err -> if (_votes.value !is UiState.Success) _votes.value = UiState.Error(r.message, r.offline)
            }
        }
    }

    fun setHome(v: Int) {
        _home.value = v.coerceIn(0, 20)
    }

    fun setAway(v: Int) {
        _away.value = v.coerceIn(0, 20)
    }

    fun save() {
        if (_busy.value) return
        _busy.value = true
        viewModelScope.launch {
            when (val r = c.account.savePrediction(id, _home.value, _away.value)) {
                is ApiResult.Ok -> _notice.value = "Đã lưu dự đoán ${r.data.homeGoals}-${r.data.awayGoals}"
                is ApiResult.Err -> _notice.value = r.message
            }
            _busy.value = false
            loadPrediction(silent = true)
        }
    }

    fun vote(c0: VoteCandidate) {
        if (_busy.value) return
        _busy.value = true
        viewModelScope.launch {
            when (val r = c.account.vote(id, c0)) {
                is ApiResult.Ok -> {
                    _votes.value = UiState.Success(r.data)
                    _notice.value = "Đã bình chọn ${c0.name}"
                }
                is ApiResult.Err -> _notice.value = r.message
            }
            _busy.value = false
        }
    }

    fun clearNotice() {
        _notice.value = null
    }
}

@Composable
fun PredictionTab(d: FixtureDetail, onLogin: () -> Unit) {
    val fixtureId = d.fixture.id
    val vm = appViewModel(key = "predict-$fixtureId") { PredictionViewModel(fixtureId, it) }
    val session by LocalAppContainer.current.account.session.collectAsStateWithLifecycle()
    val prediction by vm.prediction.collectAsStateWithLifecycle()
    val votes by vm.votes.collectAsStateWithLifecycle()
    val home by vm.home.collectAsStateWithLifecycle()
    val away by vm.away.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    val f = d.fixture

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        notice?.let { n ->
            item {
                Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.secondaryContainer).padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(n, style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = vm::clearNotice) { Text("Đóng") }
                }
            }
        }

        // ---------------- FR16: dự đoán tỉ số
        item { SectionTitle("Dự đoán tỉ số") }
        item {
            when (val s = prediction) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = { vm.loadPrediction() })
                is UiState.Success -> {
                    val p = s.data
                    Card(Modifier.fillMaxWidth().padding(horizontal = 16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            if (p.open && session != null) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    ScoreStepper(f.home.shortName ?: f.home.name, home, vm::setHome, Modifier.weight(1f))
                                    Text("–", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(horizontal = 8.dp))
                                    ScoreStepper(f.away.shortName ?: f.away.name, away, vm::setAway, Modifier.weight(1f))
                                }
                                Button(onClick = vm::save, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                                    Text(if (p.mine == null) "Lưu dự đoán" else "Cập nhật dự đoán")
                                }
                            } else if (p.open) {
                                Text("Đăng nhập để dự đoán tỉ số trận này.", style = MaterialTheme.typography.bodyMedium)
                                Button(onClick = onLogin) { Text("Đăng nhập") }
                            } else {
                                Tag(
                                    when (p.lockReason) {
                                        "not_scheduled" -> "Chưa nhận dự đoán — trận chưa có lịch xác định"
                                        else -> "Đã khóa dự đoán"
                                    },
                                    MaterialTheme.colorScheme.tertiary,
                                )
                            }

                            val mine = p.mine
                            Text(
                                if (mine != null) "Dự đoán của bạn: ${f.home.name} ${mine.homeGoals} - ${mine.awayGoals} ${f.away.name}" + (mine.updatedAt?.let { " (lưu lúc ${Fmt.time(it)})" } ?: "")
                                else if (session != null) "Bạn chưa dự đoán trận này." else "",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            p.result?.let { res ->
                                Text("Kết quả dùng để chấm: ${res.home} - ${res.away} (${res.note ?: "sau 90 phút và bù giờ"})", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                                val pts = mine?.points
                                if (pts != null) {
                                    Text(
                                        "Bạn được $pts điểm" + if (mine?.recalculated == true) " (đã tính lại theo kết quả nguồn đính chính)" else "",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                            if (p.resultVoid) Text("Trận bị hủy/bỏ dở nên không tính điểm.", style = MaterialTheme.typography.bodyMedium)
                            if (p.result == null && !p.resultVoid && !p.open) {
                                Text(
                                    when (f.status.group) {
                                        "postponed" -> "Trận bị hoãn — dự đoán được giữ và chờ lịch thi đấu mới."
                                        "cancelled" -> "Trận bị hủy — không tính điểm."
                                        else -> "Điểm được chấm khi kết quả được xác nhận hoàn tất."
                                    },
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Text(
                                "Khóa lúc ${Fmt.time(p.locksAt)} ${Fmt.shortDateOf(p.locksAt)} (giờ bóng lăn, theo đồng hồ máy chủ) hoặc ngay khi trận bắt đầu. " +
                                    "Đúng tỉ số: ${p.rules.exact} điểm • đúng kết quả thắng/hòa/thua: ${p.rules.outcome} điểm • còn lại: ${p.rules.other} điểm. " +
                                    "Tỉ số chấm là sau 90 phút và bù giờ, không tính hiệp phụ, luân lưu. Điểm không quy đổi thành tiền hoặc tài sản.",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        // ---------------- FR17: bình chọn cầu thủ
        item { SectionTitle("Cầu thủ được cộng đồng yêu thích") }
        when (val s = votes) {
            UiState.Loading -> item { LoadingView() }
            is UiState.Error -> item { ErrorView(s.message, onRetry = { vm.loadVotes() }) }
            is UiState.Success -> {
                val v = s.data
                item {
                    Text(
                        when {
                            v.open -> "Đang mở bình chọn" + (v.closesAt?.let { " — đóng lúc ${Fmt.time(it)}" } ?: " — đóng 15 phút sau khi trận kết thúc")
                            v.reason == "not_started" -> "Bình chọn mở khi trận đấu bắt đầu."
                            v.reason == "not_played" -> "Trận không diễn ra nên không có bình chọn."
                            else -> "Bình chọn đã đóng" + (v.closesAt?.let { " lúc ${Fmt.time(it)}" } ?: "") + "."
                        } + " Tổng ${v.totalVotes} phiếu.",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(horizontal = 16.dp),
                    )
                }
                if (v.open && session == null) item { TextButton(onClick = onLogin, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Đăng nhập để bình chọn") } }
                if (v.candidates.isEmpty() && v.reason != "not_started") item { Hint("Chưa có danh sách cầu thủ (nguồn chưa công bố đội hình).") }
                items(v.candidates, key = { "${it.teamId}-${it.playerKey}" }) { cand ->
                    val mv = v.mine
                    val selected = mv != null && mv.playerKey == cand.playerKey && mv.teamId == cand.teamId
                    VoteRow(
                        cand = cand,
                        teamName = if (cand.side == "home") f.home.shortName ?: f.home.name else f.away.shortName ?: f.away.name,
                        total = v.totalVotes,
                        selected = selected,
                        enabled = v.open && session != null && !busy,
                        onVote = { vm.vote(cand) },
                    )
                }
                item { Hint(v.note.ifBlank { "Bình chọn của cộng đồng, tách biệt với danh hiệu cầu thủ xuất sắc chính thức." } + " Mỗi người một phiếu, được đổi trước khi bình chọn đóng.") }
            }
        }
    }
}

@Composable
private fun ScoreStepper(label: String, value: Int, onChange: (Int) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically) {
            FilledTonalIconButton(onClick = { onChange(value - 1) }, enabled = value > 0) { Icon(Icons.Filled.Remove, contentDescription = "Giảm số bàn của $label") }
            Text(
                "$value",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                modifier = Modifier.width(48.dp).semantics { contentDescription = "$label $value bàn" },
            )
            FilledTonalIconButton(onClick = { onChange(value + 1) }, enabled = value < 20) { Icon(Icons.Filled.Add, contentDescription = "Tăng số bàn của $label") }
        }
    }
}

@Composable
private fun VoteRow(cand: VoteCandidate, teamName: String, total: Int, selected: Boolean, enabled: Boolean, onVote: () -> Unit) {
    val fan = LocalFanColors.current
    val share = if (total > 0) cand.votes.toFloat() / total else 0f
    Row(
        Modifier
            .fillMaxWidth()
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onVote)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null, enabled = enabled)
        Column(Modifier.weight(1f)) {
            PlayerListItem(cand.name, cand.number, cand.position, cand.photoUrl, teamName = teamName) {
                Text("${cand.votes} phiếu", style = MaterialTheme.typography.labelLarge)
            }
            Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp).height(6.dp).clip(RoundedCornerShape(3.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
                if (share > 0f) Box(Modifier.fillMaxHeight().fillMaxWidth(share).clip(RoundedCornerShape(3.dp)).background(if (cand.side == "home") fan.home else fan.away))
            }
        }
    }
}
