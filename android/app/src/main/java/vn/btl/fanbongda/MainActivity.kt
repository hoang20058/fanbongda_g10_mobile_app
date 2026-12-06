package vn.btl.fanbongda

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import kotlinx.coroutines.flow.MutableStateFlow
import vn.btl.fanbongda.notifications.NotificationHelper
import vn.btl.fanbongda.ui.FanAppRoot
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Routes
import vn.btl.fanbongda.ui.theme.FanTheme

class MainActivity : ComponentActivity() {
    /** Màn hình cần mở khi người dùng chạm vào thông báo (trận đấu hoặc bài viết). */
    private val pendingRoute = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIntent(intent)
        val container = (application as FanApp).container
        setContent {
            FanTheme {
                CompositionLocalProvider(LocalAppContainer provides container) {
                    FanAppRoot(
                        pendingRoute = pendingRoute,
                        onPendingHandled = { pendingRoute.value = null },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        val articleId = intent?.getLongExtra(NotificationHelper.EXTRA_ARTICLE_ID, -1L) ?: -1L
        val fixtureId = intent?.getLongExtra(NotificationHelper.EXTRA_FIXTURE_ID, -1L) ?: -1L
        when {
            articleId > 0 -> pendingRoute.value = Routes.article(articleId)
            fixtureId > 0 -> pendingRoute.value = Routes.match(fixtureId)
        }
    }
}
