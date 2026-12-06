package vn.btl.fanbongda.notifications

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import vn.btl.fanbongda.FanApp
import vn.btl.fanbongda.data.AccountRepository
import vn.btl.fanbongda.data.IncomingNotification

/**
 * Đăng ký token Firebase Cloud Messaging với backend.
 * Chỉ hoạt động khi dự án có app/google-services.json; nếu không, ứng dụng dùng WebSocket
 * để nhận thông báo khi đang mở.
 */
class PushRegistrar(
    private val context: Context,
    private val account: AccountRepository,
    private val scope: CoroutineScope,
) {
    val available: Boolean
        get() = try {
            FirebaseApp.getApps(context).isNotEmpty()
        } catch (_: Exception) {
            false
        }

    fun registerIfPossible() {
        if (!available || !account.isLoggedIn) return
        try {
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { token -> scope.launch { account.registerDevice(token) } }
                .addOnFailureListener { e -> Log.w("Push", "Không lấy được token FCM: ${e.message}") }
        } catch (e: Exception) {
            Log.w("Push", "Firebase chưa được cấu hình: ${e.message}")
        }
    }
}

/** Nhận data message từ FCM (khi ứng dụng ở nền hoặc đã đóng). */
class FcmService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val app = application as FanApp
        app.container.appScope.launch { app.container.account.registerDevice(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        val id = d["notificationId"]?.toLongOrNull() ?: return
        val app = application as FanApp
        app.container.notifications.show(
            IncomingNotification(
                id = id,
                type = d["type"] ?: "",
                title = d["title"] ?: message.notification?.title ?: "",
                body = d["body"] ?: message.notification?.body ?: "",
                fixtureId = d["fixtureId"]?.toLongOrNull(),
                articleId = d["articleId"]?.toLongOrNull(),
            ),
        )
    }
}
