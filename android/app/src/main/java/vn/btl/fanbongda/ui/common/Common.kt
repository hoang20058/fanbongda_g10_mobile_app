package vn.btl.fanbongda.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Science
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import vn.btl.fanbongda.data.FixtureSummary
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.theme.LocalFanColors
import vn.btl.fanbongda.ui.util.Fmt

/** Trạng thái chung của một màn hình: đang tải / có dữ liệu / lỗi (NFR07: loading, empty, error). */
sealed interface UiState<out T> {
    data object Loading : UiState<Nothing>
    data class Success<T>(val data: T) : UiState<T>
    data class Error(val message: String, val offline: Boolean = false) : UiState<Nothing>
}

@Composable
fun LoadingView(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator()
    }
}

@Composable
fun ErrorView(message: String, onRetry: (() -> Unit)?, modifier: Modifier = Modifier) {
    MessageView(icon = Icons.Filled.CloudOff, title = "Không tải được dữ liệu", message = message, modifier = modifier) {
        if (onRetry != null) Button(onClick = onRetry) { Text("Thử lại") }
    }
}

@Composable
fun EmptyView(title: String, message: String? = null, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    MessageView(icon = Icons.Outlined.Inbox, title = title, message = message, modifier = modifier) { action?.invoke() }
}

@Composable
fun MessageView(
    icon: ImageVector,
    title: String,
    message: String?,
    modifier: Modifier = Modifier,
    action: @Composable () -> Unit = {},
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(48.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        if (message != null) {
            Text(message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        action()
    }
}

/** Nhãn bắt buộc khi chạy bằng dữ liệu mô phỏng (mục 10 của đặc tả). */
@Composable
fun DataModeBanner() {
    val meta by LocalAppContainer.current.football.meta.collectAsStateWithLifecycle()
    val m = meta ?: return
    val demo = m.archiveDemo
    if (demo != null) {
        ArchiveClockBanner(demo)
        return
    }
    val archive = m.archivedCalendar
    if (!m.isSimulated && archive == null) return
    Surface(color = MaterialTheme.colorScheme.tertiary.copy(alpha = 0.12f)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Science, contentDescription = null, tint = MaterialTheme.colorScheme.tertiary, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Text(
                if (archive != null) {
                    "Đang xem mùa ${archive.seasonLabel} · Hôm nay là ${Fmt.shortDateOf(archive.anchorAt)}, ngày thi đấu cuối đã đồng bộ."
                } else {
                    "Dữ liệu mô phỏng — chế độ phát lại. Đội, cầu thủ và kết quả là hư cấu."
                },
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.tertiary,
            )
        }
    }
}

/** Biểu tượng đội: logo nếu nguồn có, nếu không là chữ viết tắt trên nền màu cố định theo tên. */
@Composable
fun TeamCrest(name: String, logoUrl: String?, size: Dp = 28.dp, shortName: String? = null) {
    if (logoUrl != null) {
        AsyncImage(
            model = logoUrl,
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.size(size),
        )
        return
    }
    val palette = listOf(
        Color(0xFF0B6E4F), Color(0xFF2457A6), Color(0xFFB54708), Color(0xFF7A3E9D),
        Color(0xFF00796B), Color(0xFFC62828), Color(0xFF455A64), Color(0xFF8D6E00),
    )
    val color = palette[Math.floorMod(name.hashCode(), palette.size)]
    val initials = (shortName ?: name.split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) }).take(3).uppercase()
    Box(Modifier.size(size).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Text(initials, color = Color.White, fontSize = (size.value * 0.34f).sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
fun FollowButton(following: Boolean, onToggle: () -> Unit) {
    IconButton(onClick = onToggle, modifier = Modifier.semantics { contentDescription = if (following) "Bỏ theo dõi" else "Theo dõi" }) {
        Icon(
            if (following) Icons.Filled.Star else Icons.Filled.StarBorder,
            contentDescription = null,
            tint = if (following) Color(0xFFF2B400) else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 16.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

/** Một dòng trận trong danh sách (FR04): đội nhà, đội khách, giờ/trạng thái, tỉ số nếu có. */
@Composable
fun FixtureRow(f: FixtureSummary, onClick: () -> Unit, showDate: Boolean = false, showCompetition: Boolean = false) {
    val fan = LocalFanColors.current
    val live = f.status.isLive
    val showScore = f.status.isLive || f.status.isFinished
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.width(64.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (showDate) {
                Text(Fmt.shortDateOf(f.kickoffAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(
                Fmt.statusShort(f.status, f.kickoffAt),
                style = MaterialTheme.typography.labelLarge,
                color = when {
                    live -> fan.live
                    f.status.group == "postponed" || f.status.group == "cancelled" -> MaterialTheme.colorScheme.tertiary
                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                },
                fontWeight = if (live) FontWeight.Bold else FontWeight.Normal,
                maxLines = 1,
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (showCompetition) {
                Text(f.competition.name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            TeamLine(f.home.name, f.home.logoUrl, f.home.shortName, if (showScore) f.score.home else null, bold = (f.score.home ?: 0) > (f.score.away ?: 0) && f.status.isFinished)
            TeamLine(f.away.name, f.away.logoUrl, f.away.shortName, if (showScore) f.score.away else null, bold = (f.score.away ?: 0) > (f.score.home ?: 0) && f.status.isFinished)
        }
    }
}

@Composable
private fun TeamLine(name: String, logo: String?, short: String?, score: Int?, bold: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        TeamCrest(name, logo, size = 20.dp, shortName = short)
        Spacer(Modifier.width(10.dp))
        Text(
            name,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            score?.toString() ?: "",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = if (bold) FontWeight.Bold else FontWeight.SemiBold,
            modifier = Modifier.width(28.dp),
            textAlign = TextAlign.End,
        )
    }
}

/** Nhãn nhỏ dạng "chip" (nguồn dữ liệu, trạng thái…). */
@Composable
fun Tag(text: String, color: Color, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        color = color,
        modifier = modifier
            .clip(RoundedCornerShape(6.dp))
            .background(color.copy(alpha = 0.12f))
            .padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

@Composable
fun ResultBadge(result: String) {
    val fan = LocalFanColors.current
    val (label, color) = when (result) {
        "W" -> "T" to fan.win
        "D" -> "H" to fan.draw
        else -> "B" to fan.loss
    }
    val desc = when (result) {
        "W" -> "Thắng"
        "D" -> "Hòa"
        else -> "Thua"
    }
    Box(
        Modifier.size(24.dp).clip(RoundedCornerShape(6.dp)).background(color).semantics { contentDescription = desc },
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = Color.White, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun OutlinedActionButton(text: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick) { Text(text) }
}

@Composable
fun VSpace(h: Dp) = Spacer(Modifier.height(h))

/** FR09: điểm cầu thủ do nguồn chấm — luôn hiện số, màu chỉ để hỗ trợ (FR18). */
@Composable
fun RatingBadge(rating: Double, compact: Boolean = false) {
    val color = when {
        rating >= 8.0 -> Color(0xFF1B7F3B)
        rating >= 7.0 -> Color(0xFF3FA34D)
        rating >= 6.5 -> Color(0xFFB98900)
        else -> Color(0xFFD0453F)
    }
    val text = Fmt.rating(rating)
    Text(
        text,
        color = Color.White,
        style = if (compact) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.Bold,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(color)
            .padding(horizontal = if (compact) 4.dp else 8.dp, vertical = if (compact) 0.dp else 2.dp)
            .semantics { contentDescription = "Điểm $text" },
    )
}
