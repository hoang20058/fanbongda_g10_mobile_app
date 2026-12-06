@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.AnalysisItem
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.InsightResponse
import vn.btl.fanbongda.data.QaResponse
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.Fmt

/** FR12 (hỏi đáp thống kê) + FR13 (nhận định trước trận). */
class MatchExtrasViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _insight = MutableStateFlow<UiState<InsightResponse>>(UiState.Loading)
    val insight: StateFlow<UiState<InsightResponse>> = _insight.asStateFlow()

    private val _answers = MutableStateFlow<List<QaResponse>>(emptyList())
    val answers: StateFlow<List<QaResponse>> = _answers.asStateFlow()

    private val _suggestions = MutableStateFlow<List<String>>(emptyList())
    val suggestions: StateFlow<List<String>> = _suggestions.asStateFlow()

    private val _asking = MutableStateFlow(false)
    val asking: StateFlow<Boolean> = _asking.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    init {
        loadInsight()
        viewModelScope.launch {
            (c.football.questionSuggestions(id) as? ApiResult.Ok)?.let { _suggestions.value = it.data.suggestions }
        }
    }

    fun loadInsight() {
        _insight.value = UiState.Loading
        viewModelScope.launch {
            _insight.value = when (val r = c.football.insight(id)) {
                is ApiResult.Ok -> UiState.Success(r.data)
                is ApiResult.Err -> UiState.Error(r.message, r.offline)
            }
        }
    }

    fun ask(question: String) {
        val q = question.trim()
        if (q.length < 3 || _asking.value) return
        _asking.value = true
        _error.value = null
        viewModelScope.launch {
            when (val r = c.football.ask(id, q)) {
                is ApiResult.Ok -> _answers.value = listOf(r.data) + _answers.value
                is ApiResult.Err -> _error.value = r.message
            }
            _asking.value = false
        }
    }
}

/**
 * Tab Phân tích: tóm tắt trận (FR11), hỏi đáp thống kê (FR12), nhận định trước trận (FR13).
 * Mọi phần đều ghi rõ nguồn và thời điểm dữ liệu (BR06).
 */
@Composable
fun AnalysisTab(d: FixtureDetail, vm: MatchDetailViewModel) {
    val fixtureId = d.fixture.id
    val extras = appViewModel(key = "extras-$fixtureId") { MatchExtrasViewModel(fixtureId, it) }
    val analysis by vm.analysis.collectAsStateWithLifecycle()
    val insight by extras.insight.collectAsStateWithLifecycle()
    val answers by extras.answers.collectAsStateWithLifecycle()
    val suggestions by extras.suggestions.collectAsStateWithLifecycle()
    val asking by extras.asking.collectAsStateWithLifecycle()
    val error by extras.error.collectAsStateWithLifecycle()
    var question by rememberSaveable { mutableStateOf("") }
    val scheduled = d.fixture.status.isScheduled

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        if (scheduled) insightSection(insight, extras::loadInsight)

        if (!scheduled) {
            item { SectionTitle("Tóm tắt trận") }
            when (val s = analysis) {
                UiState.Loading -> item { CenteredProgress() }
                is UiState.Error -> item { Hint(s.message) }
                is UiState.Success -> {
                    if (s.data.items.isEmpty()) {
                        item {
                            Hint(
                                when (s.data.pendingReason) {
                                    "waiting_halftime" -> "Tóm tắt đầu tiên sẽ có sau hiệp một."
                                    "not_played" -> "Trận đấu không diễn ra nên chưa có tóm tắt."
                                    else -> "Chưa có tóm tắt."
                                },
                            )
                        }
                    }
                    items(s.data.items, key = { "a-${it.kind}-${it.checkpoint}" }) { Box(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) { AnalysisCard(it) } }
                    item {
                        Hint(
                            "Nhận xét chỉ dựa trên số liệu của nguồn, không khẳng định nguyên nhân hay kết quả. xG là số bàn thắng kỳ vọng, không phải xác suất thắng trận." +
                                if (!s.data.aiConfigured) " Máy chủ chưa cấu hình dịch vụ AI nên đang dùng tóm tắt theo mẫu câu." else "",
                        )
                    }
                }
            }
        }

        // ---------------- FR12: hỏi đáp thống kê
        item { SectionTitle("Hỏi đáp thống kê") }
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = question,
                    onValueChange = { if (it.length <= 200) question = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Ví dụ: Đội nào tạo nhiều cơ hội hơn?") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = {
                        extras.ask(question)
                        question = ""
                    }),
                )
                IconButton(onClick = {
                    extras.ask(question)
                    question = ""
                }, enabled = !asking && question.trim().length >= 3) {
                    if (asking) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    else Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Gửi câu hỏi")
                }
            }
        }
        if (suggestions.isNotEmpty()) {
            item {
                FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    suggestions.forEach { s -> AssistChip(onClick = { extras.ask(s) }, label = { Text(s) }) }
                }
            }
        }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 16.dp)) } }
        itemsIndexed(answers, key = { i, _ -> "q-${answers.size - i}" }) { _, a -> Box(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) { AnswerCard(a) } }
        item { Hint("Câu trả lời chỉ dựa trên dữ liệu đã đồng bộ của trận này; nếu không có dữ liệu phù hợp, hệ thống sẽ báo chưa đủ thông tin.") }

        if (!scheduled) insightSection(insight, extras::loadInsight)
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.insightSection(state: UiState<InsightResponse>, onRetry: () -> Unit) {
    item { SectionTitle("Nhận định trước trận") }
    when (state) {
        UiState.Loading -> item { CenteredProgress() }
        is UiState.Error -> item { Hint(state.message) }
        is UiState.Success -> item { Box(Modifier.padding(horizontal = 16.dp)) { InsightCard(state.data) } }
    }
}

@Composable
private fun CenteredProgress() {
    Row(Modifier.fillMaxWidth().padding(24.dp), horizontalArrangement = Arrangement.Center) { CircularProgressIndicator() }
}

@Composable
private fun AnalysisCard(a: AnalysisItem) {
    val title = when (a.kind) {
        "fulltime" -> "Kết thúc trận"
        "halftime" -> "Sau hiệp một"
        else -> "Mốc phút ${a.checkpoint}"
    }
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                if (a.source == "ai") Tag("Nhận xét do AI tạo", MaterialTheme.colorScheme.tertiary)
                else Tag("Tóm tắt theo mẫu câu", MaterialTheme.colorScheme.primary)
            }
            Text(a.content, style = MaterialTheme.typography.bodyLarge)
            a.aiFallbackReason?.let {
                Text(
                    if (it == "timeout") "Dịch vụ AI không phản hồi kịp — đang hiển thị bản tóm tắt theo mẫu câu."
                    else "Dịch vụ AI gặp lỗi — đang hiển thị bản tóm tắt theo mẫu câu.",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.tertiary,
                )
            }
            Text(
                "Dựa trên dữ liệu trận cập nhật lúc ${Fmt.timeWithSeconds(a.dataUpdatedAt)} (phiên bản ${a.dataVersion})" + (a.model?.let { " • mô hình $it" } ?: ""),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun AnswerCard(a: QaResponse) {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Hỏi: ${a.question}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(a.answer, style = MaterialTheme.typography.bodyLarge, color = if (a.insufficient) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                when (a.source) {
                    "ai" -> Tag("Trả lời do AI tạo từ dữ liệu trận", MaterialTheme.colorScheme.tertiary)
                    "rules" -> Tag("Trả lời từ số liệu trận", MaterialTheme.colorScheme.primary)
                    else -> Tag("Chưa đủ thông tin", MaterialTheme.colorScheme.error)
                }
            }
            Text(
                "Dữ liệu cập nhật lúc ${Fmt.timeWithSeconds(a.dataUpdatedAt)} (phiên bản ${a.dataVersion})",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun InsightCard(r: InsightResponse) {
    val fan = LocalFanColors.current
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Tag("Nhận định định tính từ số liệu quá khứ", MaterialTheme.colorScheme.primary)
            Text(r.insight.content, style = MaterialTheme.typography.bodyLarge)
            if (r.insight.basis.isNotEmpty()) {
                Text("Cơ sở: ${r.insight.basis.joinToString("; ")}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            val p = r.prediction
            val pct = p.percent
            if (p.available && pct != null) {
                Text("Dự đoán của nguồn ${p.source ?: ""}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                PercentBar("Chủ nhà thắng", pct.home, fan.home)
                PercentBar("Hòa", pct.draw, fan.draw)
                PercentBar("Khách thắng", pct.away, fan.away)
                p.advice?.let { Text("Lời khuyên của nguồn (nguyên văn): $it", style = MaterialTheme.typography.bodyMedium) }
                Text(
                    "Phần trăm do ${p.source ?: "nguồn dữ liệu"} tính, ứng dụng không tự tạo xác suất. Lấy lúc ${Fmt.dateTime(p.fetchedAt)}.",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Text(
                    when (p.reason) {
                        "not_supported" -> "Nguồn dữ liệu hiện tại không có dự đoán xác suất — chỉ hiển thị nhận định định tính."
                        "no_data" -> "Nguồn chưa có dự đoán cho trận này."
                        else -> "Chưa lấy được dự đoán của nguồn."
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun PercentBar(label: String, value: Double?, color: androidx.compose.ui.graphics.Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.width(110.dp))
        Box(Modifier.weight(1f).height(10.dp).clip(RoundedCornerShape(5.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
            if (value != null && value > 0) Box(Modifier.fillMaxHeight().fillMaxWidth((value / 100.0).toFloat().coerceIn(0f, 1f)).clip(RoundedCornerShape(5.dp)).background(color))
        }
        Text(value?.let { "${Fmt.number(it)}%" } ?: "—", style = MaterialTheme.typography.labelLarge, modifier = Modifier.width(56.dp).padding(start = 8.dp))
    }
}
