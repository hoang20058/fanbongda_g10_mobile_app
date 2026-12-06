package vn.btl.fanbongda.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import vn.btl.fanbongda.MainActivity
import vn.btl.fanbongda.R
import vn.btl.fanbongda.data.IncomingNotification

/**
 * Hiển thị thông báo sự kiện trận đấu. Chạm vào thông báo → mở đúng trận (mục 7, luồng cá nhân hóa).
 * Cùng một thông báo có thể đến cả qua WebSocket và FCM → chống hiển thị lặp theo id.
 */
class NotificationHelper(private val context: Context) {
    companion object {
        const val CHANNEL_ID = "match_events"
        const val EXTRA_FIXTURE_ID = "fixtureId"
        const val EXTRA_ARTICLE_ID = "articleId"
    }

    private val shown = LinkedHashSet<Long>()

    fun createChannel() {
        val channel = NotificationChannel(CHANNEL_ID, "Sự kiện trận đấu", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Nhắc trước trận, bắt đầu, bàn thắng, thẻ đỏ, kết thúc và tin tức của các đội/giải bạn theo dõi"
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    /** Hệ điều hành đã cho phép ứng dụng hiển thị thông báo chưa (Android 13+ cần cấp quyền). */
    fun permissionGranted(): Boolean {
        val runtimeOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return runtimeOk && NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    @Synchronized
    fun show(n: IncomingNotification) {
        if (!shown.add(n.id)) return
        if (shown.size > 200) shown.remove(shown.first())
        if (!permissionGranted()) return

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            n.fixtureId?.let { putExtra(EXTRA_FIXTURE_ID, it) }
            n.articleId?.let { putExtra(EXTRA_ARTICLE_ID, it) }
        }
        val pending = PendingIntent.getActivity(
            context,
            n.id.toInt(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ball)
            .setContentTitle(n.title)
            .setContentText(n.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(n.body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(n.id.toInt(), notification)
        } catch (_: SecurityException) {
            // Quyền bị thu hồi giữa chừng — bỏ qua, màn hình Cài đặt thông báo sẽ giải thích
        }
    }
}
