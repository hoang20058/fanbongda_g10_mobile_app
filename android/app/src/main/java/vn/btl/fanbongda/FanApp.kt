package vn.btl.fanbongda

import android.app.Application
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

class FanApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        // Đọc phiên đăng nhập đã lưu trước khi giao diện hiển thị (dữ liệu rất nhỏ)
        runBlocking(Dispatchers.IO) { container.sessionStore.load() }
        container.notifications.createChannel()
        container.liveSocket.start()
        container.appScope.launch {
            container.football.loadMeta()
            container.account.validateSession()
            container.push.registerIfPossible()
        }
    }
}
