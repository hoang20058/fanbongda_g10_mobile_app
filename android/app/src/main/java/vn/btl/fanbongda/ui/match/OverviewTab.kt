package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.TeamForm
import vn.btl.fanbongda.data.TeamRef
import vn.btl.fanbongda.ui.common.FixtureRow
import vn.btl.fanbongda.ui.common.ResultBadge
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.EventText
import vn.btl.fanbongda.ui.util.Fmt

/** Tổng quan: thông tin trận, diễn biến chính, đối đầu và phong độ (FR06, FR07). */
@Composable
fun OverviewTab(d: FixtureDetail, vm: MatchDetailViewModel, onFixture: (Long) -> Unit) {
    val h2h by vm.h2h.collectAsStateWithLifecycle()
    val f = d.fixture
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 24.dp)) {
        item {
            InfoCard(
                listOfNotNull(
                    "Giải đấu" to f.competition.name,
                    f.season?.let { "Mùa giải" to it },
                    f.round?.let { "Vòng" to it },
                    "Thời gian" to Fmt.dateTime(f.kickoffAt),
                    "Trạng thái" to Fmt.statusLabel(f.status),
                    // Địa điểm và trọng tài chỉ hiển thị khi nguồn có dữ liệu
                    f.venue.name?.let { "Sân" to (it + (f.venue.city?.let { c -> ", $c" } ?: "")) },
                    f.referee?.let { "Trọng tài" to it },
                ),
            )
        }

        val keyEvents = d.events.items.filter {
            !it.isCancelled && ((it.type == "GOAL" && it.detail != "MISSED_PENALTY") || (it.type == "CARD" && it.detail != "YELLOW"))
        }
        if (keyEvents.isNotEmpty()) {
            item { SectionTitle("Diễn biến chính") }
            items(keyEvents, key = { "k${it.id}" }) { e ->
                val team = if (e.side == "home") f.home.name else if (e.side == "away") f.away.name else null
                val t = EventText.describe(e)
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(Fmt.minute(e.minute, e.extraMinute), modifier = Modifier.width(52.dp), fontWeight = FontWeight.SemiBold)
                    Text(t.icon, modifier = Modifier.width(32.dp))
                    Text("${t.lines.firstOrNull() ?: ""} ${team?.let { "($it)" } ?: ""}", style = MaterialTheme.typography.bodyMedium)
                }
            }
        }

        item { SectionTitle("Đối đầu") }
        when (val s = h2h) {
            UiState.Loading -> item { Row(Modifier.fillMaxWidth().padding(24.dp), horizontalArrangement = Arrangement.Center) { CircularProgressIndicator() } }
            is UiState.Error -> item { Hint(s.message) }
            is UiState.Success -> {
                val hh = s.data.headToHead
                if (hh.sampleSize == 0) {
                    item { Hint("Chưa có kết quả đối đầu giữa hai đội.") }
                } else {
                    val scope = listOfNotNull(hh.scope, hh.source).joinToString(" • ")
                    item { H2HSummary(f.home, f.away, hh.homeWins, hh.draws, hh.awayWins, scope) }
                    if (hh.meetings.isEmpty()) {
                        items(hh.matches, key = { "h${it.id}" }) { m -> FixtureRow(m, onClick = { onFixture(m.id) }, showDate = true, showCompetition = true) }
                    } else {
                        items(hh.meetings, key = { "h${it.key}" }) { m ->
                            val action = m.fixtureId?.let { id -> Modifier.clickable { onFixture(id) } } ?: Modifier
                            Column(Modifier.fillMaxWidth().then(action).padding(horizontal = 16.dp, vertical = 8.dp)) {
                                Text(listOfNotNull(Fmt.date(m.kickoffAt), m.competitionName).joinToString(" • "),
                                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    TeamCrest(m.home.name, m.home.logoUrl, size = 22.dp, shortName = m.home.shortName)
                                    Text(m.home.name, modifier = Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium)
                                    Text("${m.homeGoals} – ${m.awayGoals}", fontWeight = FontWeight.SemiBold)
                                    Text(m.away.name, modifier = Modifier.weight(1f).padding(end = 8.dp), style = MaterialTheme.typography.bodyMedium,
                                        textAlign = androidx.compose.ui.text.style.TextAlign.End)
                                    TeamCrest(m.away.name, m.away.logoUrl, size = 22.dp, shortName = m.away.shortName)
                                }
                            }
                        }
                    }
                }
                item { SectionTitle("Phong độ gần đây") }
                item { FormCard(f.home, s.data.form.home) }
                item { FormCard(f.away, s.data.form.away) }
                item {
                    Hint("Tỉ lệ thắng chỉ thống kê các trận đã kết thúc trong phạm vi nêu trên, không phải xác suất thắng trận tiếp theo.")
                }
            }
        }
    }
}

@Composable
private fun InfoCard(rows: List<Pair<String, String>>) {
    Card(Modifier.fillMaxWidth().padding(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            rows.forEach { (k, v) ->
                Row {
                    Text(k, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(100.dp))
                    Text(v, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

@Composable
private fun H2HSummary(home: TeamRef, away: TeamRef, hw: Int, d: Int, aw: Int, scope: String) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
                Counter(hw.toString(), "${home.shortName ?: home.name} thắng")
                Counter(d.toString(), "Hòa")
                Counter(aw.toString(), "${away.shortName ?: away.name} thắng")
            }
            Text("Trong $scope", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp))
        }
    }
}

@Composable
private fun Counter(value: String, label: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun FormCard(team: TeamRef, form: TeamForm) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        TeamCrest(team.name, team.logoUrl, size = 28.dp, shortName = team.shortName)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(team.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (form.sampleSize == 0) {
                Text("Chưa có trận đã kết thúc", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                Text(
                    "Thắng ${form.wins}/${form.sampleSize} trận (${form.winRate ?: 0}%) • ${form.scope}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        // Mới nhất bên phải
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            form.matches.reversed().forEach { ResultBadge(it.result) }
        }
    }
}

@Composable
fun Hint(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
    )
}
