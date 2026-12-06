package vn.btl.fanbongda.ui.common

import android.os.SystemClock
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import vn.btl.fanbongda.data.ArchiveDemoClock
import vn.btl.fanbongda.ui.util.Fmt
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable
internal fun ArchiveClockBanner(clock: ArchiveDemoClock) {
    val origin = remember(clock) { SystemClock.elapsedRealtime() }
    var elapsed by remember(clock) { mutableLongStateOf(0L) }
    LaunchedEffect(clock) {
        while (true) {
            elapsed = SystemClock.elapsedRealtime() - origin
            delay(400)
        }
    }
    val time = Fmt.parse(clock.now)?.plusMillis(elapsed * clock.speed)
        ?.atZone(ZoneId.of("Asia/Ho_Chi_Minh"))?.format(DateTimeFormatter.ofPattern("HH:mm · dd/MM/yyyy"))
    Surface(color = MaterialTheme.colorScheme.primaryContainer) {
        Text(
            "Demo theo giờ Việt Nam · ${time ?: "—"} · ×${clock.speed}\nDữ liệu thật mùa ${clock.season}",
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 7.dp),
            style = MaterialTheme.typography.labelMedium,
        )
    }
}
