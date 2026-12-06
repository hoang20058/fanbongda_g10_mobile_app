package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.MatchEvent
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.util.EventText
import vn.btl.fanbongda.ui.util.Fmt

/**
 * Diễn biến: bàn thắng, penalty, thẻ phạt, thay người, VAR theo dữ liệu nguồn (FR06, FR14).
 * Sự kiện bị nguồn hủy (ví dụ bàn thắng không được công nhận sau VAR) vẫn hiển thị, gạch ngang.
 * Đội nhà bên trái, đội khách bên phải; mới nhất ở trên.
 */
@Composable
fun TimelineTab(d: FixtureDetail, playback: Boolean = false) {
    val f = d.fixture
    val events = d.events.items.sortedWith(compareByDescending<MatchEvent> { it.minute }.thenByDescending { it.extraMinute ?: 0 }.thenByDescending { it.id })
    if (events.isEmpty()) {
        EmptyView(
            title = when {
                f.status.isScheduled -> "Trận đấu chưa bắt đầu"
                f.status.group == "postponed" || f.status.group == "cancelled" -> "Trận đấu không diễn ra"
                !d.events.available -> "Nguồn chưa cung cấp diễn biến"
                else -> "Chưa có sự kiện nào"
            },
            message = when {
                playback && f.status.isLive -> "Sự kiện đã lưu sẽ xuất hiện theo phút thi đấu."
                f.status.isLive -> "Diễn biến sẽ tự cập nhật khi nguồn có dữ liệu mới."
                else -> null
            },
        )
        return
    }
    val htHome = f.score.htHome
    val htAway = f.score.htAway
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        if (f.status.isFinished) item { Marker("Kết thúc • ${f.score.home ?: "-"} - ${f.score.away ?: "-"}") }
        var htShown = false
        events.forEachIndexed { index, e ->
            if (!htShown && e.minute <= 45 && htHome != null && htAway != null && (index == 0 || events[index - 1].minute > 45)) {
                htShown = true
                item(key = "ht") { Marker("Hết hiệp 1 • $htHome - $htAway") }
            }
            item(key = e.id) {
                EventRow(e, if (e.side == "home") f.home.name else if (e.side == "away") f.away.name else null)
            }
        }
        item {
            Text(
                "Nội dung chỉ dựa trên các trường dữ liệu nguồn đã xác nhận.",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(16.dp),
            )
        }
    }
}

@Composable
private fun Marker(text: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f))
        Text(text, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        HorizontalDivider(Modifier.weight(1f))
    }
}

@Composable
private fun EventRow(e: MatchEvent, teamName: String?) {
    val t = EventText.describe(e)
    val isAway = e.side == "away"
    val sentence = EventText.sentence(e, teamName)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .alpha(if (e.isCancelled) 0.55f else 1f)
            .clearAndSetSemantics { contentDescription = sentence },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f)) { if (!isAway) EventContent(t, e, alignEnd = true) }
        Column(Modifier.width(64.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(Fmt.minute(e.minute, e.extraMinute), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
            Text(t.icon, style = MaterialTheme.typography.titleMedium)
        }
        Box(Modifier.weight(1f)) { if (isAway) EventContent(t, e, alignEnd = false) }
    }
}

@Composable
private fun EventContent(t: EventText.Text, e: MatchEvent, alignEnd: Boolean) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            t.title,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            textDecoration = if (e.isCancelled) TextDecoration.LineThrough else null,
            textAlign = if (alignEnd) TextAlign.End else TextAlign.Start,
        )
        t.lines.forEach {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = if (alignEnd) TextAlign.End else TextAlign.Start,
            )
        }
        if (e.isCancelled) Tag("Đã bị hủy theo cập nhật của nguồn", MaterialTheme.colorScheme.error)
    }
}
