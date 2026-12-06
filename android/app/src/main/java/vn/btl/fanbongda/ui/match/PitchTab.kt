@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.PitchResponse
import vn.btl.fanbongda.data.PitchShot
import vn.btl.fanbongda.data.PlayerHeatmap
import vn.btl.fanbongda.data.ShotTotals
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.EventText
import vn.btl.fanbongda.ui.util.Fmt
import kotlin.math.hypot

/**
 * P2 — FR19 (sơ đồ cú sút, heatmap) và FR20 (theo dõi trận trên sân theo sự kiện).
 *  - Chỉ vẽ khi nguồn có tọa độ; không dựng bản đồ từ số tổng (đặc tả FR19).
 *  - Dữ liệu mẫu ở chế độ demo luôn có nhãn "Dữ liệu mẫu".
 *  - Phần theo dõi trực tiếp chỉ dựa vào sự kiện, không mô phỏng chuyển động cầu thủ hay bóng (FR20).
 */
class PitchViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _state = MutableStateFlow<UiState<PitchResponse>>(UiState.Loading)
    val state: StateFlow<UiState<PitchResponse>> = _state.asStateFlow()
    private var lastVersion = -1

    init {
        load()
        // Dữ liệu trận đổi phiên bản (có cú sút mới…) → tải lại
        viewModelScope.launch { c.liveSocket.fixtureUpdates.collect { f -> if (f.id == id && f.version != lastVersion) load() } }
        viewModelScope.launch { c.liveSocket.reconnected.collect { load() } }
    }

    fun load() {
        viewModelScope.launch {
            when (val r = c.football.pitch(id)) {
                is ApiResult.Ok -> {
                    lastVersion = r.data.version
                    _state.value = UiState.Success(r.data)
                }
                is ApiResult.Err -> if (_state.value !is UiState.Success) _state.value = UiState.Error(r.message, r.offline)
            }
        }
    }
}

private val HOME_COLOR = Color(0xFFFFD54F)
private val AWAY_COLOR = Color(0xFF64B5F6)
private val GRASS = Color(0xFF2E7D32)
private val GRASS_STRIPE = Color(0xFF388E3C)
private val LINE = Color(0xCCFFFFFF)

private fun outcomeLabel(o: String) = when (o) {
    "goal" -> "Bàn thắng"
    "saved" -> "Trúng đích, bị cản phá"
    "blocked" -> "Bị chặn"
    else -> "Ra ngoài"
}

private fun situationLabel(s: String) = when (s) {
    "penalty" -> "phạt đền"
    "set_piece" -> "tình huống cố định"
    else -> null
}

@Composable
fun PitchTab(d: FixtureDetail) {
    val fixtureId = d.fixture.id
    val vm = appViewModel(key = "pitch-$fixtureId") { PitchViewModel(fixtureId, it) }
    val state by vm.state.collectAsStateWithLifecycle()
    var mode by rememberSaveable { mutableIntStateOf(0) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LiveTracker(d)
        when (val s = state) {
            UiState.Loading -> Text("Đang tải dữ liệu sân…", style = MaterialTheme.typography.labelMedium)
            is UiState.Error -> Column {
                Text(s.message, color = MaterialTheme.colorScheme.error)
                TextButton(onClick = vm::load) { Text("Thử lại") }
            }
            is UiState.Success -> {
                val p = s.data
                if (!p.available) {
                    InfoBox(if (p.providerSupports) "Chưa có dữ liệu tọa độ" else "Nguồn dữ liệu không hỗ trợ sơ đồ cú sút và heatmap", p.note)
                } else {
                    if (p.isSample) {
                        Tag(p.sourceLabel ?: "Dữ liệu mẫu (chế độ demo)", MaterialTheme.colorScheme.tertiary)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = mode == 0, onClick = { mode = 0 }, label = { Text("Sơ đồ cú sút") })
                        FilterChip(selected = mode == 1, onClick = { mode = 1 }, label = { Text("Heatmap cầu thủ") })
                    }
                    if (mode == 0) ShotMapSection(p) else HeatmapSection(p)
                }
            }
        }
    }
}

// ------------------------------------------------------------------ FR20: theo dõi theo sự kiện
@Composable
private fun LiveTracker(d: FixtureDetail) {
    val f = d.fixture
    if (!f.status.isLive && !f.status.isFinished) return
    val fan = LocalFanColors.current
    val recent = d.events.items.filter { !it.isCancelled }.sortedWith(compareBy({ it.minute }, { it.extraMinute ?: 0 })).takeLast(3).reversed()
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (f.status.isLive) "Theo dõi trực tiếp" else "Diễn biến gần nhất", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                if (f.status.isLive) Tag(f.status.elapsed?.let { Fmt.minute(it, f.status.extra) } ?: Fmt.statusLabel(f.status), fan.live)
            }
            Text(
                "${f.home.name} ${f.score.home ?: "-"} - ${f.score.away ?: "-"} ${f.away.name}",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            if (recent.isEmpty()) {
                Text("Chưa có sự kiện nào từ nguồn dữ liệu.", style = MaterialTheme.typography.bodySmall)
            } else {
                recent.forEach { e ->
                    val team = when (e.teamId) {
                        f.home.id -> f.home.name
                        f.away.id -> f.away.name
                        else -> null
                    }
                    Text(EventText.sentence(e, team), style = MaterialTheme.typography.bodySmall)
                }
            }
            Text(
                "Cập nhật theo sự kiện do nguồn dữ liệu cung cấp — không mô phỏng chuyển động của cầu thủ hay bóng.",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun InfoBox(title: String, body: String) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(8.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// ------------------------------------------------------------------ vẽ sân (105 × 68 m)
private fun DrawScope.drawPitch() {
    val w = size.width
    val h = size.height
    val sx = w / 105f
    val sy = h / 68f
    val stroke = Stroke(width = 1.5.dp.toPx())
    drawRect(GRASS)
    for (i in 0 until 10) {
        if (i % 2 == 0) drawRect(GRASS_STRIPE, topLeft = Offset(i * w / 10f, 0f), size = Size(w / 10f, h))
    }
    drawRect(LINE, topLeft = Offset.Zero, size = size, style = stroke)
    drawLine(LINE, Offset(w / 2f, 0f), Offset(w / 2f, h), strokeWidth = stroke.width)
    drawCircle(LINE, radius = 9.15f * sx, center = Offset(w / 2f, h / 2f), style = stroke)
    drawCircle(LINE, radius = 2.dp.toPx(), center = Offset(w / 2f, h / 2f))
    val paW = 16.5f * sx
    val paH = 40.32f * sy
    val gaW = 5.5f * sx
    val gaH = 18.32f * sy
    drawRect(LINE, topLeft = Offset(0f, (h - paH) / 2f), size = Size(paW, paH), style = stroke)
    drawRect(LINE, topLeft = Offset(w - paW, (h - paH) / 2f), size = Size(paW, paH), style = stroke)
    drawRect(LINE, topLeft = Offset(0f, (h - gaH) / 2f), size = Size(gaW, gaH), style = stroke)
    drawRect(LINE, topLeft = Offset(w - gaW, (h - gaH) / 2f), size = Size(gaW, gaH), style = stroke)
    drawCircle(LINE, radius = 2.dp.toPx(), center = Offset(11f * sx, h / 2f))
    drawCircle(LINE, radius = 2.dp.toPx(), center = Offset(w - 11f * sx, h / 2f))
}

/** Đội nhà tấn công sang phải, đội khách tấn công sang trái. */
private fun shotOffset(s: PitchShot, w: Float, h: Float): Offset {
    val x = if (s.side == "home") s.x else 100.0 - s.x
    val y = if (s.side == "home") s.y else 100.0 - s.y
    return Offset((x / 100.0 * w).toFloat(), (y / 100.0 * h).toFloat())
}

private fun DrawScope.drawShotGlyph(outcome: String, center: Offset, color: Color, big: Boolean = true) {
    val r = (if (outcome == "goal" && big) 7 else 5).dp.toPx()
    when (outcome) {
        "goal" -> {
            drawCircle(color, radius = r, center = center)
            drawCircle(Color.White, radius = r, center = center, style = Stroke(2.dp.toPx()))
        }
        "saved" -> drawCircle(color, radius = r, center = center)
        "blocked" -> drawRect(color, topLeft = Offset(center.x - r, center.y - r), size = Size(2 * r, 2 * r))
        else -> drawCircle(color, radius = r, center = center, style = Stroke(2.dp.toPx()))
    }
}

// ------------------------------------------------------------------ FR19: sơ đồ cú sút
@Composable
private fun ShotMapSection(p: PitchResponse) {
    var filter by rememberSaveable { mutableStateOf("all") }
    var selected by remember(p.version, filter) { mutableStateOf<PitchShot?>(null) }
    val shots = p.shots.filter { filter == "all" || it.side == filter }

    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = filter == "all", onClick = { filter = "all" }, label = { Text("Cả hai đội") })
        FilterChip(selected = filter == "home", onClick = { filter = "home" }, label = { Text(p.home.name) })
        FilterChip(selected = filter == "away", onClick = { filter = "away" }, label = { Text(p.away.name) })
    }

    val description = "Sơ đồ cú sút: ${p.home.name} ${p.totals.home.shots} cú sút, ${p.away.name} ${p.totals.away.shots} cú sút. Danh sách chi tiết ở bên dưới."
    Canvas(
        Modifier
            .fillMaxWidth()
            .aspectRatio(105f / 68f)
            .clip(RoundedCornerShape(8.dp))
            .semantics { contentDescription = description }
            .pointerInput(shots) {
                detectTapGestures { tap ->
                    val w = size.width.toFloat()
                    val h = size.height.toFloat()
                    val nearest = shots.minByOrNull { s ->
                        val o = shotOffset(s, w, h)
                        hypot(o.x - tap.x, o.y - tap.y)
                    }
                    selected = nearest?.takeIf { s ->
                        val o = shotOffset(s, w, h)
                        hypot(o.x - tap.x, o.y - tap.y) < 28.dp.toPx()
                    }
                }
            },
    ) {
        drawPitch()
        shots.forEach { s -> drawShotGlyph(s.outcome, shotOffset(s, size.width, size.height), if (s.side == "home") HOME_COLOR else AWAY_COLOR) }
        selected?.let { s -> drawCircle(Color.White, radius = 12.dp.toPx(), center = shotOffset(s, size.width, size.height), style = Stroke(2.dp.toPx())) }
    }

    selected?.let { s ->
        val team = if (s.side == "home") p.home.name else p.away.name
        val extra = situationLabel(s.situation)?.let { ", $it" } ?: ""
        Text(
            "${Fmt.minute(s.minute, s.extraMinute)} — ${s.playerName ?: "Không rõ cầu thủ"} ($team): ${outcomeLabel(s.outcome)}$extra",
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
        )
    } ?: Text("Chạm vào một điểm trên sân để xem chi tiết cú sút.", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

    Legend(p)
    TotalsLine(p.home.name, "→", p.totals.home, HOME_COLOR)
    TotalsLine(p.away.name, "←", p.totals.away, AWAY_COLOR)

    if (shots.isNotEmpty()) {
        HorizontalDivider()
        Text("Danh sách cú sút", style = MaterialTheme.typography.titleSmall)
        shots.sortedWith(compareBy({ it.minute }, { it.extraMinute ?: 0 })).forEach { s ->
            val team = if (s.side == "home") (p.home.shortName ?: p.home.name) else (p.away.shortName ?: p.away.name)
            val extra = situationLabel(s.situation)?.let { " ($it)" } ?: ""
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Canvas(Modifier.size(16.dp)) { drawShotGlyph(s.outcome, center, if (s.side == "home") HOME_COLOR.copy(alpha = 1f) else AWAY_COLOR, big = false) }
                Text(Fmt.minute(s.minute, s.extraMinute), style = MaterialTheme.typography.labelMedium, modifier = Modifier.width(44.dp))
                Text(
                    "${s.playerName ?: "Không rõ cầu thủ"} • $team — ${outcomeLabel(s.outcome)}$extra",
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    } else {
        Text("Chưa có cú sút nào.", style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Legend(p: PitchResponse) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            listOf("goal", "saved", "blocked", "off_target").forEach { o ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Canvas(Modifier.size(16.dp)) {
                        drawRect(GRASS)
                        drawShotGlyph(o, center, Color.White, big = false)
                    }
                    Text(outcomeLabel(o), style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Text(
            "Màu vàng: ${p.home.name} (tấn công sang phải) • Màu xanh: ${p.away.name} (tấn công sang trái)",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun TotalsLine(name: String, arrow: String, t: ShotTotals, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.size(12.dp)) { drawCircle(color) }
        Text(
            "$name $arrow: ${t.shots} cú sút • ${t.onTarget} trúng đích • ${t.goals} bàn • ${t.blocked} bị chặn • ${t.offTarget} ra ngoài",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

// ------------------------------------------------------------------ FR19: heatmap cầu thủ
@Composable
private fun HeatmapSection(p: PitchResponse) {
    var side by rememberSaveable { mutableStateOf("home") }
    val players = p.heatmaps.filter { it.side == side }.sortedByDescending { it.touches }
    var selectedKey by rememberSaveable(side) { mutableStateOf<String?>(null) }
    val current = players.firstOrNull { it.playerKey == selectedKey } ?: players.firstOrNull()

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = side == "home", onClick = { side = "home" }, label = { Text(p.home.name) })
        FilterChip(selected = side == "away", onClick = { side = "away" }, label = { Text(p.away.name) })
    }
    if (players.isEmpty() || current == null) {
        Text("Chưa có dữ liệu vị trí cho cầu thủ của đội này.", style = MaterialTheme.typography.bodySmall)
        return
    }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        players.forEach { h ->
            FilterChip(selected = h.playerKey == current.playerKey, onClick = { selectedKey = h.playerKey }, label = { Text(h.playerName) })
        }
    }

    val zone = mostActiveZone(current)
    Canvas(
        Modifier
            .fillMaxWidth()
            .aspectRatio(105f / 68f)
            .clip(RoundedCornerShape(8.dp))
            .semantics { contentDescription = "Heatmap của ${current.playerName}: ${current.touches} lần chạm bóng, hoạt động nhiều nhất ở $zone" },
    ) {
        drawPitch()
        val max = current.cells.flatten().maxOrNull()?.takeIf { it > 0 } ?: return@Canvas
        val cw = size.width / current.cols
        val ch = size.height / current.rows
        current.cells.forEachIndexed { r, row ->
            row.forEachIndexed { c, v ->
                if (v > 0) {
                    val t = v.toFloat() / max
                    val color = lerp(Color(0xFFFFEB3B), Color(0xFFD32F2F), t).copy(alpha = 0.25f + 0.6f * t)
                    drawRect(color, topLeft = Offset(c * cw, r * ch), size = Size(cw, ch))
                }
            }
        }
    }
    Text(
        "${current.playerName}: ${current.touches} lần chạm bóng — hoạt động nhiều nhất ở $zone. Hướng tấn công →",
        style = MaterialTheme.typography.bodySmall,
    )
    Text(
        "Ô càng đỏ đậm là khu vực cầu thủ chạm bóng càng nhiều.",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** Mô tả bằng chữ khu vực hoạt động chính (không phụ thuộc màu sắc). */
private fun mostActiveZone(h: PlayerHeatmap): String {
    if (h.cols <= 0 || h.rows <= 0 || h.cells.isEmpty()) return "—"
    val thirds = IntArray(3)
    val lanes = IntArray(3)
    h.cells.forEachIndexed { r, row ->
        row.forEachIndexed { c, v ->
            thirds[minOf(2, c * 3 / h.cols)] += v
            lanes[minOf(2, r * 3 / h.rows)] += v
        }
    }
    val third = when (thirds.indices.maxByOrNull { thirds[it] }) {
        0 -> "phần sân nhà"
        1 -> "khu giữa sân"
        else -> "phần sân đối phương"
    }
    val lane = when (lanes.indices.maxByOrNull { lanes[it] }) {
        0 -> "cánh trái"
        1 -> "trung lộ"
        else -> "cánh phải"
    }
    return "$third, $lane"
}
