package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.ui.competition.StandingsTable

@Composable
internal fun MatchStandingsTab(detail: FixtureDetail, vm: MatchDetailViewModel, onTeam: (Long) -> Unit) {
    val standings by vm.standings.collectAsStateWithLifecycle()
    val fixture = detail.fixture
    var requested by remember(fixture.id) { mutableStateOf(false) }
    LaunchedEffect(fixture.id, fixture.status.group, fixture.score.home, fixture.score.away) {
        if (!requested || !fixture.status.isScheduled) vm.loadStandings(silent = requested)
        requested = true
    }
    LaunchedEffect(fixture.id) {
        while (true) {
            delay(30_000)
            vm.refreshStandingsWhileActive()
        }
    }
    Column {
        Text(
            listOfNotNull(fixture.competition.name, fixture.season?.let { "Mùa $it" }).joinToString(" · "),
            style = MaterialTheme.typography.titleSmall,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
        )
        StandingsTable(standings, onTeam, onRetry = { vm.loadStandings() }, highlightedTeams = setOf(fixture.home.id, fixture.away.id))
    }
}
