@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.news

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.NewsArticle
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel
import vn.btl.fanbongda.ui.common.ErrorView
import vn.btl.fanbongda.ui.common.LoadingView
import vn.btl.fanbongda.ui.common.Tag
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.Fmt

class ArticleViewModel(private val id: Long, private val c: AppContainer) : ViewModel() {
    private val _state = MutableStateFlow<UiState<NewsArticle>>(UiState.Loading)
    val state: StateFlow<UiState<NewsArticle>> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.value = UiState.Loading
        viewModelScope.launch {
            _state.value = when (val r = c.football.article(id)) {
                is ApiResult.Ok -> UiState.Success(r.data)
                is ApiResult.Err -> UiState.Error(r.message, r.offline)
            }
        }
    }
}

/** Chi tiết tin: tiêu đề, tóm tắt, đội liên quan và đường dẫn tới bài gốc của nguồn. */
@Composable
fun ArticleScreen(id: Long, nav: Nav) {
    val vm = appViewModel(key = "article-$id") { ArticleViewModel(id, it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val uriHandler = LocalUriHandler.current
    var openError by remember { mutableStateOf<String?>(null) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text((state as? UiState.Success)?.data?.sourceName ?: "Tin tức", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
            )
        },
    ) { padding ->
        when (val s = state) {
            UiState.Loading -> LoadingView(Modifier.padding(padding))
            is UiState.Error -> ErrorView(s.message, onRetry = vm::load, modifier = Modifier.padding(padding))
            is UiState.Success -> {
                val a = s.data
                Column(
                    Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    a.imageUrl?.let { url ->
                        AsyncImage(
                            model = url,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp)),
                        )
                    }
                    if (a.simulated) Tag("Bản tin mô phỏng", MaterialTheme.colorScheme.tertiary)
                    Text(a.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                    Text(
                        "${a.sourceName} • ${Fmt.dateTime(a.publishedAt)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    a.summary?.let { Text(it, style = MaterialTheme.typography.bodyLarge) }

                    if (a.teams.isNotEmpty()) {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            a.teams.forEach { t ->
                                AssistChip(
                                    onClick = { nav.team(t.id) },
                                    label = { Text(t.name) },
                                    leadingIcon = { TeamCrest(t.name, t.logoUrl, size = 18.dp, shortName = t.shortName) },
                                )
                            }
                        }
                    }

                    a.url?.let { url ->
                        Button(onClick = {
                            openError = try {
                                uriHandler.openUri(url)
                                null
                            } catch (_: Exception) {
                                "Không mở được trình duyệt trên thiết bị"
                            }
                        }, modifier = Modifier.fillMaxWidth()) { Text("Đọc bài đầy đủ trên ${a.sourceName}") }
                        openError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelMedium) }
                    }
                    a.fixtureId?.let { fid ->
                        OutlinedButton(onClick = { nav.match(fid) }, modifier = Modifier.fillMaxWidth()) { Text("Xem trận đấu") }
                    }

                    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(8.dp)) {
                        Text(
                            if (a.simulated) {
                                "Bản tin mô phỏng được dựng tự động từ lịch thi đấu, bảng xếp hạng và diễn biến đã xác nhận trong chế độ phát lại — đội và cầu thủ là hư cấu, không phải tin thật."
                            } else {
                                "Ứng dụng chỉ hiển thị tiêu đề và đoạn tóm tắt do ${a.sourceName} đăng qua RSS. Nội dung đầy đủ và bản quyền thuộc về nguồn tin."
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(12.dp),
                        )
                    }
                }
            }
        }
    }
}
