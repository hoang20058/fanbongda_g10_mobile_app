package vn.btl.fanbongda.ui.match

import android.os.SystemClock
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.FixtureStatus
import vn.btl.fanbongda.data.MatchEvent
import vn.btl.fanbongda.data.Score

internal fun FixtureDetail.canPlayArchive(): Boolean =
    provider == "api-football" && fixture.status.code == "FT" && events.available &&
        events.items.isNotEmpty() && events.items.all { it.minute in 0..90 && (it.extraMinute ?: 0) in 0..30 }

private const val MINUTE_MS = 60_000L

private class ArchiveTimeline(private val original: FixtureDetail) {
    private val ordered = original.events.items.sortedWith(
        compareBy<MatchEvent> { it.minute }.thenBy { it.extraMinute ?: 0 }.thenBy { it.id },
    )
    private val firstExtra = stoppageAt(45)
    private val secondExtra = stoppageAt(90)
    private val halfTime = (45 + firstExtra) * MINUTE_MS
    private val secondHalf = halfTime + 2 * MINUTE_MS
    val duration = secondHalf + (45 + secondExtra) * MINUTE_MS
    private val timedEvents = ordered.map { event ->
        val minute = event.minute + (event.extraMinute ?: 0).coerceAtLeast(0)
        val time = if (event.minute <= 45) minute * MINUTE_MS
            else secondHalf + (minute - 45) * MINUTE_MS
        time.coerceAtMost(duration) to event
    }.sortedBy { it.first }
    private val goals = timedEvents.filter { (_, event) ->
        event.type == "GOAL" && !event.isCancelled && event.detail != "MISSED_PENALTY"
    }
    private val halfScore = original.fixture.score.htHome to original.fixture.score.htAway
    private val finalScore = original.fixture.score.home to original.fixture.score.away
    private val reconstructedHalf = tally(halfTime)
    val hasRunningScore =
        finalScore.first != null && finalScore.second != null && goals.all { (_, event) -> event.side in setOf("home", "away") } &&
            tally(duration) == finalScore &&
            (halfScore.first == null || halfScore.second == null || reconstructedHalf == halfScore)

    private fun stoppageAt(minute: Int): Int = ordered.filter { it.minute == minute }.maxOfOrNull { it.extraMinute ?: 0 } ?: 0

    private fun tally(position: Long): Pair<Int, Int> {
        var home = 0
        var away = 0
        for ((time, event) in goals) {
            if (time > position) continue
            val scoresFor = if (event.detail == "OWN_GOAL") {
                when (event.side) {
                    "home" -> "away"
                    "away" -> "home"
                    else -> null
                }
            } else event.side
            if (scoresFor == "home") home++
            if (scoresFor == "away") away++
        }
        return home to away
    }

    fun snapshot(position: Long): FixtureDetail {
        if (position >= duration) return original
        val minute = (position / MINUTE_MS).toInt()
        val phase = when {
            position < halfTime -> FixtureStatus("1H", "live", minute.coerceAtMost(45), (minute - 45).takeIf { it > 0 })
            position < secondHalf -> FixtureStatus("HT", "live", 45, firstExtra.takeIf { it > 0 })
            else -> {
                val secondMinute = 45 + ((position - secondHalf) / MINUTE_MS).toInt()
                FixtureStatus("2H", "live", secondMinute.coerceAtMost(90), (secondMinute - 90).takeIf { it > 0 })
            }
        }
        val score = tally(position)
        val half = when {
            position < halfTime -> null to null
            halfScore.first != null && halfScore.second != null -> halfScore
            hasRunningScore -> reconstructedHalf
            else -> null to null
        }
        return original.copy(
            fixture = original.fixture.copy(
                status = phase,
                score = Score(score.first.takeIf { hasRunningScore }, score.second.takeIf { hasRunningScore }, half.first, half.second),
            ),
            events = original.events.copy(items = timedEvents.takeWhile { it.first <= position }.map { it.second }),
        )
    }
}

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
internal fun ArchivedMatchPlayback(original: FixtureDetail, onExit: () -> Unit, onTeam: (Long) -> Unit) {
    val timeline = remember(original) { ArchiveTimeline(original) }
    var position by rememberSaveable(original.fixture.id) { mutableLongStateOf(0L) }
    var playing by rememberSaveable(original.fixture.id) { mutableStateOf(true) }
    var speed by rememberSaveable(original.fixture.id) { mutableIntStateOf(30) }

    LaunchedEffect(timeline, playing, speed) {
        if (!playing) return@LaunchedEffect
        var lastTick = SystemClock.elapsedRealtime()
        while (position < timeline.duration) {
            delay(200)
            val now = SystemClock.elapsedRealtime()
            position = (position + (now - lastTick) * speed).coerceAtMost(timeline.duration)
            lastTick = now
        }
        playing = false
    }

    val snapshot = timeline.snapshot(position)
    Column(Modifier.fillMaxSize()) {
        Surface(color = MaterialTheme.colorScheme.primaryContainer) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                val season = original.fixture.season?.let { " · Mùa $it" }.orEmpty()
                Text("Phát lại trận thật$season", style = MaterialTheme.typography.titleSmall)
                if (!timeline.hasRunningScore && position < timeline.duration) {
                    Text("Diễn biến đã lưu chưa đủ để dựng tỉ số từng phút. Tỉ số chính thức hiện khi kết thúc.",
                        style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        MatchHeader(snapshot, onTeam, playback = true)
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(onClick = { playing = !playing }, enabled = position < timeline.duration) {
                Text(if (playing) "Tạm dừng" else "Tiếp tục")
            }
            TextButton(onClick = { position = 0; playing = true }) { Text("Phát lại từ đầu") }
            TextButton(onClick = onExit) { Text("Thoát") }
        }
        FlowRow(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (option in listOf(15, 30, 60)) {
                FilterChip(selected = speed == option, onClick = { speed = option }, label = { Text("×$option") })
            }
        }
        Column(Modifier.weight(1f)) {
            TimelineTab(snapshot, playback = true)
        }
    }
}
