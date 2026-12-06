@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.StatItem
import vn.btl.fanbongda.ui.common.EmptyView
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.Fmt
import vn.btl.fanbongda.ui.util.MetricGlossary

/**
 * FR07 + FR18: so sánh thống kê hai đội bằng thanh so sánh, luôn kèm số liệu và nhãn.
 * FR10: chạm tên chỉ số để xem giải thích tiếng Việt.
 * BR02: chỉ số thiếu hiển thị "Chưa có dữ liệu", không vẽ biểu đồ rỗng.
 */
@Composable
fun StatsTab(d: FixtureDetail) {
    val f = d.fixture
    var glossaryKey by rememberSaveable { mutableStateOf<String?>(null) }

    if (!d.stats.available) {
        EmptyView(
            title = if (f.status.isScheduled) "Thống kê sẽ có khi trận đấu bắt đầu" else "Nguồn chưa cung cấp thống kê cho trận này",
            message = if (f.status.isScheduled) null else "Một số giải hoặc mùa giải không có thống kê theo trận.",
        )
        return
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                TeamCrest(f.home.name, f.home.logoUrl, size = 24.dp, shortName = f.home.shortName)
                Spacer(Modifier.width(8.dp))
                Text(f.home.shortName ?: f.home.name, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                Text(f.away.shortName ?: f.away.name, style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.End, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                TeamCrest(f.away.name, f.away.logoUrl, size = 24.dp, shortName = f.away.shortName)
            }
        }
        items(d.stats.items, key = { it.key }) { s -> ComparisonBar(s, onInfo = { glossaryKey = s.key }) }
        item {
            Text(
                "Số liệu do nguồn dữ liệu cung cấp • cập nhật lúc ${Fmt.timeWithSeconds(d.syncedAt)}. Chạm vào tên chỉ số để xem giải thích.",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(16.dp),
            )
        }
    }

    glossaryKey?.let { key ->
        val entry = MetricGlossary.entry(key)
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(onDismissRequest = { glossaryKey = null }, sheetState = sheetState) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(entry?.label ?: key, style = MaterialTheme.typography.titleLarge)
                Text(entry?.definition ?: "Chưa có giải thích cho chỉ số này.", style = MaterialTheme.typography.bodyLarge)
                entry?.unit?.let { Text("Đơn vị / phạm vi: $it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                entry?.note?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.secondaryContainer)
                            .padding(12.dp),
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                    )
                }
            }
        }
    }
}

@Composable
private fun ComparisonBar(s: StatItem, onInfo: () -> Unit) {
    val fan = LocalFanColors.current
    val label = MetricGlossary.label(s.key)
    val home = s.home
    val away = s.away
    val homeText = home?.let { MetricGlossary.format(s.key, it) } ?: "—"
    val awayText = away?.let { MetricGlossary.format(s.key, it) } ?: "—"
    val desc = if (home == null || away == null) "$label: chưa có dữ liệu" else "$label: đội nhà $homeText, đội khách $awayText"

    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).semantics(mergeDescendants = true) { contentDescription = desc }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(homeText, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.width(64.dp))
            Row(
                Modifier.weight(1f).clip(RoundedCornerShape(6.dp)).clickable(role = Role.Button, onClick = onInfo).padding(vertical = 4.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                Spacer(Modifier.width(4.dp))
                Icon(Icons.Outlined.Info, contentDescription = "Giải thích $label", modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(awayText, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.End, modifier = Modifier.width(64.dp))
        }
        Spacer(Modifier.height(6.dp))
        if (home == null || away == null) {
            Text(
                "Chưa có dữ liệu",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center,
            )
        } else {
            val total = home + away
            val homeFrac = if (total > 0) (home / total).toFloat() else 0f
            val awayFrac = if (total > 0) (away / total).toFloat() else 0f
            Row(Modifier.fillMaxWidth().height(8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                // Thanh đội nhà mọc từ giữa sang trái, đội khách từ giữa sang phải
                Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
                    if (homeFrac > 0f) {
                        Box(
                            Modifier.fillMaxHeight().fillMaxWidth(homeFrac).align(Alignment.CenterEnd)
                                .clip(RoundedCornerShape(4.dp)).background(if (home >= away) fan.home else fan.home.copy(alpha = 0.45f)),
                        )
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
                    if (awayFrac > 0f) {
                        Box(
                            Modifier.fillMaxHeight().fillMaxWidth(awayFrac).align(Alignment.CenterStart)
                                .clip(RoundedCornerShape(4.dp)).background(if (away >= home) fan.away else fan.away.copy(alpha = 0.45f)),
                        )
                    }
                }
            }
        }
    }
}
