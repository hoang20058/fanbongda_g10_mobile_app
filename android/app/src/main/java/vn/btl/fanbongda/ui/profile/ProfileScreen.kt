@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.profile

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.FanStats
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.util.Fmt

/** Cá nhân (FR01): thông tin cơ bản, cài đặt thông báo, đăng xuất. Khách có thể đăng nhập / đăng ký. */
@Composable
fun ProfileScreen(nav: Nav) {
    val c = LocalAppContainer.current
    val session by c.account.session.collectAsStateWithLifecycle()
    val follows by c.account.follows.collectAsStateWithLifecycle()
    val meta by c.football.meta.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var confirmLogout by rememberSaveable { mutableStateOf(false) }
    // FR17: điểm dự đoán và huy hiệu
    var fan by remember { mutableStateOf<FanStats?>(null) }
    LaunchedEffect(session?.user?.id) {
        fan = if (session != null) (c.account.fanStats() as? ApiResult.Ok)?.data else null
    }

    Scaffold(topBar = { TopAppBar(title = { Text("Cá nhân") }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState())) {
            val s = session
            if (s == null) {
                Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Bạn đang dùng với tư cách khách", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Bạn vẫn xem được lịch, kết quả và thông tin đội, giải. Đăng nhập để đồng bộ danh sách yêu thích và nhận thông báo.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Button(onClick = { nav.login() }) { Text("Đăng nhập") }
                            OutlinedButton(onClick = { nav.register() }) { Text("Đăng ký") }
                        }
                    }
                }
            } else {
                val u = s.user
                Row(Modifier.fillMaxWidth().padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(56.dp).background(MaterialTheme.colorScheme.primary, CircleShape), contentAlignment = Alignment.Center) {
                        Text(u.displayName.take(1).uppercase(), color = MaterialTheme.colorScheme.onPrimary, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.width(16.dp))
                    Column {
                        Text(u.displayName, style = MaterialTheme.typography.titleLarge)
                        Text(u.email, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        u.createdAt?.let { Text("Tham gia từ ${Fmt.date(it)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
                Text(
                    "Đang theo dõi ${follows.teams.size} đội, ${follows.competitions.size} giải đấu và ${follows.players.size} cầu thủ",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
                fan?.let { FanStatsCard(it) }
                Spacer(Modifier.size(12.dp))
                HorizontalDivider()
                ListItem(
                    modifier = Modifier.clickable { nav.notificationSettings() },
                    leadingContent = { Icon(Icons.Filled.Notifications, contentDescription = null) },
                    headlineContent = { Text("Cài đặt thông báo") },
                    supportingContent = { Text("Nhắc trước trận, bàn thắng, thẻ đỏ, kết thúc…") },
                    trailingContent = { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null) },
                )
                ListItem(
                    modifier = Modifier.clickable { confirmLogout = true },
                    leadingContent = { Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null) },
                    headlineContent = { Text("Đăng xuất") },
                )
                HorizontalDivider()
            }

            ListItem(
                leadingContent = { Icon(Icons.Outlined.Info, contentDescription = null) },
                headlineContent = { Text("Nguồn dữ liệu") },
                supportingContent = {
                    Text(
                        (meta?.dataModeLabel ?: "Đang kiểm tra…") +
                            ". Số liệu trận do nguồn cung cấp; nhận xét AI và tóm tắt theo mẫu được gắn nhãn riêng.",
                    )
                },
            )
        }
    }

    if (confirmLogout) {
        AlertDialog(
            onDismissRequest = { confirmLogout = false },
            title = { Text("Đăng xuất?") },
            text = { Text("Thiết bị này sẽ ngừng nhận thông báo của tài khoản cho tới khi bạn đăng nhập lại.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLogout = false
                    scope.launch { c.account.logout() }
                }) { Text("Đăng xuất") }
            },
            dismissButton = { TextButton(onClick = { confirmLogout = false }) { Text("Hủy") } },
        )
    }
}

@Composable
private fun FanStatsCard(f: FanStats) {
    Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Điểm dự đoán: ${f.points}", style = MaterialTheme.typography.titleMedium)
            Text(
                "Đã dự đoán ${f.predictions.total} trận • đã chấm ${f.predictions.scored} • đúng tỉ số ${f.predictions.exact} • đúng kết quả ${f.predictions.outcome}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            f.badges.forEach { b ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        Icons.Filled.EmojiEvents,
                        contentDescription = null,
                        tint = if (b.earned) Color(0xFFF2B400) else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            "${b.name} — " + if (b.earned) "đã đạt${b.awardedAt?.let { " ngày ${Fmt.date(it)}" } ?: ""}" else "${b.progress}/${b.threshold} điểm",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                        )
                        if (!b.earned && b.threshold > 0) {
                            LinearProgressIndicator(
                                progress = { b.progress.toFloat() / b.threshold },
                                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                            )
                        }
                        Text(b.description, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Text(f.note, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
