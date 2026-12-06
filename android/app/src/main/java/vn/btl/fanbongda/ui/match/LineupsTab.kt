@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.match

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import vn.btl.fanbongda.data.FixtureDetail
import vn.btl.fanbongda.data.Lineup
import vn.btl.fanbongda.data.LineupPlayer
import vn.btl.fanbongda.data.PlayerAbsence
import vn.btl.fanbongda.data.PlayerStat
import vn.btl.fanbongda.data.TeamRef
import vn.btl.fanbongda.ui.common.PlayerAvatar
import vn.btl.fanbongda.ui.common.PlayerListItem
import vn.btl.fanbongda.ui.common.RatingBadge
import vn.btl.fanbongda.ui.common.SectionTitle
import vn.btl.fanbongda.ui.common.TeamCrest
import vn.btl.fanbongda.ui.common.UiState
import vn.btl.fanbongda.ui.util.AbsenceReason
import vn.btl.fanbongda.ui.util.Fmt

@Composable
fun LineupsTab(d: FixtureDetail, vm: MatchDetailViewModel, onPlayer: (Long) -> Unit) {
    val f = d.fixture
    val players by vm.players.collectAsStateWithLifecycle()
    val absences by vm.absences.collectAsStateWithLifecycle()
    LaunchedEffect(f.id, f.status.isFinished) { vm.loadAbsences() }

    var preview by remember(f.id) { mutableStateOf<PlayerPreview?>(null) }
    val selectPlayer: (LineupPlayer, Double?) -> Unit = { player, rating ->
        val id = player.playerId
        if (id != null) {
            onPlayer(id)
        } else {
            preview = PlayerPreview(player.name, player.photoUrl, player.number, Fmt.position(player.position), rating)
        }
    }

    val usePrevious = f.status.isScheduled
    val current = players
    val home = LineupSide(
        f.home, d.lineups.home,
        if (usePrevious) emptyMap() else current?.home.orEmpty().associateBy { it.playerKey },
        if (usePrevious) current?.previousHome.orEmpty().associate { it.playerKey to it.rating }
        else current?.home.orEmpty().associate { it.playerKey to it.rating },
    )
    val away = LineupSide(
        f.away, d.lineups.away,
        if (usePrevious) emptyMap() else current?.away.orEmpty().associateBy { it.playerKey },
        if (usePrevious) current?.previousAway.orEmpty().associate { it.playerKey to it.rating }
        else current?.away.orEmpty().associate { it.playerKey to it.rating },
    )
    val homeRows = remember(home.lineup) { formationRows(home.lineup) }
    val awayRows = remember(away.lineup) { formationRows(away.lineup) }
    var selectedTeam by rememberSaveable(f.id) { mutableIntStateOf(0) }
    val selectedSide = if (selectedTeam == 0) home else away
    val source = if (usePrevious) {
        (current?.previousHome.orEmpty() + current?.previousAway.orEmpty())
            .mapNotNull { it.ratingSource }.distinct().takeIf { it.isNotEmpty() }?.joinToString(", ")
    } else current?.ratingSource
    val ratingLabel = when {
        usePrevious -> "Điểm trận gần nhất đã đồng bộ"
        f.status.isLive -> "Điểm trong trận · cập nhật theo nguồn"
        else -> "Điểm trận này"
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { SectionTitle("Đội hình xuất phát") }
        item { SupportingText(listOfNotNull(ratingLabel, source, "–: Chưa có điểm").joinToString(" · ")) }
        if (homeRows != null || awayRows != null) {
            item { FormationPitch(home, away, homeRows, awayRows, selectPlayer) }
        }
        if (homeRows == null) lineupList(home, home.lineup?.startXI.orEmpty(), "Nguồn chưa công bố đội hình xuất phát.", selectPlayer)
        if (awayRows == null) lineupList(away, away.lineup?.startXI.orEmpty(), "Nguồn chưa công bố đội hình xuất phát.", selectPlayer)

        item { HorizontalDivider(Modifier.padding(top = 8.dp)) }
        item {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf(home.team, away.team).forEachIndexed { index, team ->
                    SegmentedButton(
                        selected = selectedTeam == index,
                        onClick = { selectedTeam = index },
                        shape = SegmentedButtonDefaults.itemShape(index = index, count = 2),
                    ) {
                        Text(team.name, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                }
            }
        }

        item { SectionTitle("Dự bị") }
        val bench = selectedSide.lineup?.substitutes.orEmpty()
        if (bench.isEmpty()) {
            item { SupportingText("Nguồn chưa công bố danh sách dự bị.") }
        } else {
            items(bench) { player ->
                PlayerLine(player, selectedSide.stats[player.playerKey], selectedSide.ratings[player.playerKey], selectPlayer)
            }
        }

        item { HorizontalDivider(Modifier.padding(top = 8.dp)) }
        item { SectionTitle("Vắng mặt") }
        when (val state = absences) {
            UiState.Loading -> item { SupportingText("Đang tải thông tin vắng mặt…") }
            is UiState.Error -> item {
                SupportingText("Chưa tải được thông tin vắng mặt.")
                TextButton(onClick = vm::loadAbsences) { Text("Thử lại") }
            }
            is UiState.Success -> {
                if (!state.data.available) {
                    item { SupportingText("Nguồn chưa cung cấp thông tin vắng mặt cho trận này.") }
                } else {
                    val reported = if (selectedTeam == 0) state.data.home else state.data.away
                    val teamAbsences = reportedAbsences(selectedSide.lineup, reported)
                    if (teamAbsences.isEmpty()) {
                        item { SupportingText("Nguồn chưa ghi nhận cầu thủ vắng mặt của đội này.") }
                    }
                    absenceRows(teamAbsences) { player, reason ->
                        val id = player.playerId
                        if (id != null) onPlayer(id)
                        else preview = PlayerPreview(
                            player.name, player.photoUrl, player.number,
                            listOfNotNull(Fmt.position(player.position).takeIf { it.isNotBlank() }, reason).joinToString(" · "),
                        )
                    }
                }
            }
        }
    }
    preview?.let { PlayerPreviewDialog(it) { preview = null } }
}

private data class PlayerPreview(
    val name: String,
    val photoUrl: String?,
    val number: Int? = null,
    val details: String? = null,
    val rating: Double? = null,
)

@Composable
private fun PlayerPreviewDialog(player: PlayerPreview, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(player.name) },
        icon = { PlayerAvatar(player.name, player.photoUrl, player.number, Modifier.size(56.dp)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                player.number?.let { Text("Số áo $it") }
                player.details?.takeIf { it.isNotBlank() }?.let { Text(it) }
                player.rating?.let { RatingBadge(it) }
                SupportingText("Chưa có hồ sơ chi tiết đã đồng bộ.")
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Đóng") } },
    )
}

private data class LineupSide(
    val team: TeamRef,
    val lineup: Lineup?,
    val stats: Map<String, PlayerStat>,
    val ratings: Map<String, Double?>,
)

private fun formationRows(lineup: Lineup?): List<List<LineupPlayer>>? {
    if (lineup == null || lineup.startXI.isEmpty()) return null
    val starters = lineup.startXI
    val positions = starters.mapNotNull { player ->
        val parts = player.grid?.split(':') ?: return@mapNotNull null
        if (parts.size != 2) return@mapNotNull null
        val row = parts[0].toIntOrNull()?.takeIf { it in 1..11 } ?: return@mapNotNull null
        val col = parts[1].toIntOrNull()?.takeIf { it in 1..11 } ?: return@mapNotNull null
        Triple(row, col, player)
    }
    if (positions.size == starters.size && positions.distinctBy { it.first to it.second }.size == starters.size) {
        val rows = positions.groupBy { it.first }.toSortedMap()
        if (rows[1]?.size == 1 && rows.size in 2..6 && rows.keys.toList() == (1..rows.size).toList()) {
            return rows.values.map { row -> row.sortedBy { it.second }.map { it.third } }
        }
    }

    // Bản ghi cũ có thể chỉ lưu formation và thứ tự xuất phát từ nguồn.
    val formation = lineup.formation ?: return null
    val lines = formation.split('-').map { it.toIntOrNull()?.takeIf { n -> n in 1..6 } ?: return null }
    if (lines.size !in 2..5 || lines.sum() != 10 || starters.size != 11) return null
    val keeper = starters.singleOrNull { it.position == "G" || it.position == "Goalkeeper" } ?: return null
    val outfield = starters.filterNot { it == keeper }
    var offset = 0
    return listOf(listOf(keeper)) + lines.map { count ->
        outfield.subList(offset, offset + count).also { offset += count }
    }
}

@Composable
private fun FormationPitch(
    home: LineupSide,
    away: LineupSide,
    homeRows: List<List<LineupPlayer>>?,
    awayRows: List<List<LineupPlayer>>?,
    onPlayer: (LineupPlayer, Double?) -> Unit,
) {
    val halfHeight = (maxOf(homeRows?.size ?: 0, awayRows?.size ?: 0) * 91 + 12).dp
    Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column {
            TeamHeader(home.team, home.lineup?.formation, Modifier.padding(12.dp), home.lineup?.coach?.let { "HLV $it" })
            Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp).clip(RoundedCornerShape(14.dp))) {
                Canvas(Modifier.matchParentSize()) {
                    val stripe = Color(0xFF19473B)
                    val line = Color(0xFFB0D4C5).copy(alpha = 0.55f)
                    val stroke = 1.dp.toPx()
                    val edge = 5.dp.toPx()
                    val stripeHeight = size.height / 10f
                    drawRect(Color(0xFF143F35))
                    for (i in 0 until 10 step 2) {
                        drawRect(stripe, Offset(0f, i * stripeHeight), Size(size.width, stripeHeight))
                    }
                    drawRect(line, Offset(edge, edge), Size(size.width - 2 * edge, size.height - 2 * edge), style = Stroke(stroke))
                    drawLine(line, Offset(edge, center.y), Offset(size.width - edge, center.y), strokeWidth = stroke)
                    drawCircle(line, size.width * 0.13f, center, style = Stroke(stroke))
                    drawCircle(line, 2.dp.toPx(), center)
                    for (fraction in listOf(0.54f, 0.24f)) {
                        val boxWidth = size.width * fraction
                        val depth = boxWidth * 0.3f
                        val left = (size.width - boxWidth) / 2
                        drawRect(line, Offset(left, edge), Size(boxWidth, depth), style = Stroke(stroke))
                        drawRect(line, Offset(left, size.height - edge - depth), Size(boxWidth, depth), style = Stroke(stroke))
                    }
                }
                Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
                    PitchHalf(home, homeRows, Modifier.height(halfHeight), onPlayer)
                    PitchHalf(away, awayRows?.asReversed()?.map { it.asReversed() }, Modifier.height(halfHeight), onPlayer)
                }
            }
            TeamHeader(away.team, away.lineup?.formation, Modifier.padding(12.dp), away.lineup?.coach?.let { "HLV $it" })
        }
    }
}

@Composable
private fun PitchHalf(
    side: LineupSide,
    rows: List<List<LineupPlayer>>?,
    modifier: Modifier,
    onPlayer: (LineupPlayer, Double?) -> Unit,
) {
    if (rows == null) {
        Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text("Chưa có sơ đồ", color = Color.White, style = MaterialTheme.typography.bodySmall)
        }
        return
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.SpaceEvenly) {
        rows.forEach { row ->
            Row(Modifier.fillMaxWidth()) {
                row.forEach { player ->
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        PitchPlayer(player, side.ratings[player.playerKey], onPlayer)
                    }
                }
            }
        }
    }
}

@Composable
private fun PitchPlayer(player: LineupPlayer, rating: Double?, onPlayer: (LineupPlayer, Double?) -> Unit) {
    val label = remember(player.name, player.number) {
        val name = player.name.trim().split(Regex("\\s+"))
        val short = if (name.size > 2) name.first().take(1) + ". " + name.takeLast(2).joinToString(" ") else player.name
        listOfNotNull(player.number?.toString(), short).joinToString(" ")
    }
    Column(
        Modifier.fillMaxWidth()
            .clickable(onClickLabel = "Xem thông tin ${player.name}") { onPlayer(player, rating) }
            .padding(2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PlayerAvatar(player.name, player.photoUrl, player.number, Modifier.size(34.dp))
        if (rating != null) {
            RatingBadge(rating, compact = true)
        } else {
            Text("–", color = Color.White, style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.clip(RoundedCornerShape(5.dp)).background(Color(0xFF365C51)).padding(horizontal = 8.dp))
        }
        Text(label, color = Color.White, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center,
            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }
}

private fun LazyListScope.lineupList(
    side: LineupSide,
    players: List<LineupPlayer>,
    emptyMessage: String,
    onPlayer: (LineupPlayer, Double?) -> Unit,
) {
    item { TeamHeader(side.team, subtitle = side.lineup?.coach?.let { "HLV $it" }) }
    if (players.isEmpty()) item { SupportingText(emptyMessage) }
    items(players) { player -> PlayerLine(player, side.stats[player.playerKey], side.ratings[player.playerKey], onPlayer) }
}

private fun reportedAbsences(lineup: Lineup?, items: List<PlayerAbsence>): List<PlayerAbsence> {
    val squad = lineup?.let { it.startXI + it.substitutes }.orEmpty()
    return items.filterNot { absence ->
        squad.any { player ->
            player.playerKey == absence.playerKey ||
                (absence.playerKey.startsWith("n:") && player.name.equals(absence.name, ignoreCase = true))
        }
    }.distinctBy { it.playerKey }
}

private fun LazyListScope.absenceRows(absences: List<PlayerAbsence>, onPlayer: (PlayerAbsence, String) -> Unit) {
    items(absences) { player ->
        val reason = AbsenceReason.display(player.reason)
        val details = if (player.questionable) "Chưa chắc ra sân · $reason" else reason
        PlayerListItem(player.name, player.number, player.position, player.photoUrl,
            details = details, onClick = { onPlayer(player, details) })
    }
}

@Composable
private fun TeamHeader(team: TeamRef, formation: String? = null, modifier: Modifier = Modifier, subtitle: String? = null) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TeamCrest(team.name, team.logoUrl, size = 24.dp, shortName = team.shortName)
        Column(Modifier.weight(1f)) {
            Text(team.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            subtitle?.let { SupportingText(it) }
        }
        formation?.let { Text(it, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
    }
}

@Composable
private fun SupportingText(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun PlayerLine(
    player: LineupPlayer,
    stats: PlayerStat?,
    rating: Double?,
    onPlayer: (LineupPlayer, Double?) -> Unit,
) {
    val details = listOfNotNull(
        stats?.minutes?.let { "$it phút" },
        stats?.goals?.takeIf { it > 0 }?.let { "$it bàn" },
        stats?.assists?.takeIf { it > 0 }?.let { "$it kiến tạo" },
        stats?.saves?.takeIf { it > 0 }?.let { "$it cứu thua" },
    ).joinToString(" · ")
    PlayerListItem(player.name, player.number ?: stats?.number, player.position ?: stats?.position, player.photoUrl,
        details = details, onClick = { onPlayer(player, rating) }) {
        if (rating != null) RatingBadge(rating) else SupportingText("–")
    }
}
