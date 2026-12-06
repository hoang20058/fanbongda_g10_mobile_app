package vn.btl.fanbongda.ui.common

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import vn.btl.fanbongda.data.LiveSocket
import vn.btl.fanbongda.ui.LocalAppContainer

/** FR06/NFR03: báo rõ khi mất kết nối cập nhật trực tiếp (dữ liệu trên màn hình có thể đã cũ). */
@Composable
fun ConnectionBanner() {
    val state by LocalAppContainer.current.liveSocket.state.collectAsStateWithLifecycle()
    if (state == LiveSocket.State.CONNECTED) return
    WarningStrip(
        if (state == LiveSocket.State.CONNECTING) "Đang kết nối cập nhật trực tiếp…"
        else "Mất kết nối cập nhật trực tiếp — đang thử lại. Dữ liệu có thể đã cũ.",
    )
}

@Composable
fun WarningStrip(text: String) {
    Surface(color = MaterialTheme.colorScheme.errorContainer) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.WifiOff, contentDescription = null, tint = MaterialTheme.colorScheme.onErrorContainer, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onErrorContainer)
        }
    }
}
