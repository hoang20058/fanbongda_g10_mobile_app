@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.profile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.BuildConfig
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.NotificationPrefs
import vn.btl.fanbongda.data.NotificationPrefsUpdate
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.UiState

/** FR03 — bật/tắt từng loại thông báo, chọn thời gian nhắc trước trận (mặc định 15 phút). */
class NotificationSettingsViewModel(private val c: AppContainer) : ViewModel() {
    private val _state = MutableStateFlow<UiState<NotificationPrefs>>(UiState.Loading)
    val state: StateFlow<UiState<NotificationPrefs>> = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    init {
        load()
    }

    fun load() {
        _state.value = UiState.Loading
        viewModelScope.launch {
            _state.value = when (val r = c.account.notificationPrefs()) {
                is ApiResult.Ok -> UiState.Success(r.data)
                is ApiResult.Err -> UiState.Error(r.message, r.offline)
            }
        }
    }

    /** Cập nhật lạc quan; lỗi thì hoàn tác và báo người dùng. */
    fun update(local: (NotificationPrefs) -> NotificationPrefs, remote: NotificationPrefsUpdate) {
        val before = (_state.value as? UiState.Success)?.data ?: return
        _state.value = UiState.Success(local(before))
        viewModelScope.launch {
            when (val r = c.account.updateNotificationPrefs(remote)) {
                is ApiResult.Ok -> _state.value = UiState.Success(r.data)
                is ApiResult.Err -> {
                    _state.value = UiState.Success(before)
                    _messages.tryEmit(r.message)
                }
            }
        }
    }
}

@Composable
fun NotificationSettingsScreen(nav: Nav) {
    val c = LocalAppContainer.current
    val vm = appViewModel { NotificationSettingsViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val meta by c.football.meta.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val context = LocalContext.current

    // Kiểm tra lại quyền mỗi khi quay về màn hình (người dùng có thể vừa bật trong Cài đặt hệ thống)
    var granted by remember { mutableStateOf(c.notifications.permissionGranted()) }
    LifecycleResumeEffect(Unit) {
        granted = c.notifications.permissionGranted()
        onPauseOrDispose { }
    }
    var askedOnce by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok && c.notifications.permissionGranted()
        askedOnce = true
    }
    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text("Cài đặt thông báo") },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState())) {
            if (!granted) {
                Card(
                    Modifier.fillMaxWidth().padding(16.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Filled.NotificationsOff, contentDescription = null, tint = MaterialTheme.colorScheme.onErrorContainer)
                            Text("Hệ điều hành chưa cho phép hiển thị thông báo", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onErrorContainer)
                        }
                        Text(
                            "Dù đã bật trong ứng dụng, bạn sẽ không thấy thông báo cho tới khi cấp quyền cho ứng dụng.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onErrorContainer,
                        )
                        val activity = context as? Activity
                        val canAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                            (!askedOnce || (activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)))
                        Button(onClick = {
                            if (canAsk) {
                                launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                context.startActivity(
                                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                )
                            }
                        }) { Text(if (canAsk) "Cấp quyền thông báo" else "Mở cài đặt hệ thống") }
                    }
                }
            }

            when (val s = state) {
                UiState.Loading -> LoadingView()
                is UiState.Error -> ErrorView(s.message, onRetry = vm::load)
                is UiState.Success -> {
                    val p = s.data
                    val supported = p.supportedTypes.toSet()
                    ListItem(
                        headlineContent = { Text("Nhận thông báo") },
                        supportingContent = { Text(if (p.enabled) "Cho các đội và giải bạn đang theo dõi" else "Đã tắt toàn bộ thông báo") },
                        trailingContent = {
                            Switch(checked = p.enabled, onCheckedChange = { v -> vm.update({ it.copy(enabled = v) }, NotificationPrefsUpdate(enabled = v)) })
                        },
                    )
                    HorizontalDivider()
                    // Chỉ hiển thị tùy chọn sự kiện mà nguồn dữ liệu hỗ trợ
                    if ("pre_match" in supported) {
                        ToggleRow("Nhắc trước trận", "Trước giờ bóng lăn ${p.preMatchMinutes} phút", p.preMatch, p.enabled) { v ->
                            vm.update({ it.copy(preMatch = v) }, NotificationPrefsUpdate(preMatch = v))
                        }
                        Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf(15, 30, 60).forEach { m ->
                                FilterChip(
                                    selected = p.preMatchMinutes == m,
                                    enabled = p.enabled && p.preMatch,
                                    onClick = { vm.update({ it.copy(preMatchMinutes = m) }, NotificationPrefsUpdate(preMatchMinutes = m)) },
                                    label = { Text(if (m == 15) "15 phút (mặc định)" else "$m phút") },
                                )
                            }
                        }
                    }
                    if ("kickoff" in supported) {
                        ToggleRow("Trận bắt đầu", null, p.kickoff, p.enabled) { v -> vm.update({ it.copy(kickoff = v) }, NotificationPrefsUpdate(kickoff = v)) }
                    }
                    if ("goal" in supported) {
                        ToggleRow("Bàn thắng", "Kèm thông báo đính chính nếu bàn thắng bị hủy", p.goal, p.enabled) { v ->
                            vm.update({ it.copy(goal = v) }, NotificationPrefsUpdate(goal = v))
                        }
                    }
                    if ("red_card" in supported) {
                        ToggleRow("Thẻ đỏ", null, p.redCard, p.enabled) { v -> vm.update({ it.copy(redCard = v) }, NotificationPrefsUpdate(redCard = v)) }
                    }
                    if ("full_time" in supported) {
                        ToggleRow("Kết thúc trận", null, p.fullTime, p.enabled) { v -> vm.update({ it.copy(fullTime = v) }, NotificationPrefsUpdate(fullTime = v)) }
                    }
                    // Notion mục 5: thông báo tin tức (mặc định tắt, chỉ hiện khi có nguồn tin)
                    if (p.newsAvailable) {
                        ToggleRow("Tin tức về đội yêu thích", "Khi có bài viết mới nhắc tới đội (hoặc đội của cầu thủ) bạn theo dõi", p.news, p.enabled) { v ->
                            vm.update({ it.copy(news = v) }, NotificationPrefsUpdate(news = v))
                        }
                    }
                    HorizontalDivider(Modifier.padding(top = 8.dp))
                    val pushReady = BuildConfig.FCM_CONFIGURED && (meta?.pushConfigured == true)
                    Text(
                        if (pushReady) "Thông báo được gửi qua Firebase Cloud Messaging, kể cả khi ứng dụng đang đóng. Thời gian nhận còn phụ thuộc hệ điều hành và kết nối mạng."
                        else "Chưa cấu hình Firebase Cloud Messaging: thông báo chỉ đến khi ứng dụng đang mở (qua kết nối trực tiếp).",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun ToggleRow(title: String, subtitle: String?, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        headlineContent = { Text(title, color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant) },
        supportingContent = if (subtitle != null) { { Text(subtitle) } } else null,
        trailingContent = { Switch(checked = checked, enabled = enabled, onCheckedChange = onChange) },
    )
}
