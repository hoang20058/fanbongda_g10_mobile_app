package vn.btl.fanbongda.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import vn.btl.fanbongda.data.StandoutPlayer
import vn.btl.fanbongda.ui.util.Fmt

@Composable
fun PlayerAvatar(name: String, photoUrl: String?, number: Int?, modifier: Modifier) {
    Box(modifier.clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer), contentAlignment = Alignment.Center) {
        Text(
            number?.toString() ?: name.trim().take(1).uppercase(),
            color = MaterialTheme.colorScheme.onPrimaryContainer,
            fontWeight = FontWeight.Bold,
        )
        photoUrl?.takeIf { it.isNotBlank() }?.let {
            AsyncImage(it, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
    }
}

@Composable
fun PlayerListItem(
    name: String,
    number: Int?,
    position: String?,
    photoUrl: String?,
    modifier: Modifier = Modifier,
    teamName: String? = null,
    details: String? = null,
    label: String? = null,
    onClick: (() -> Unit)? = null,
    trailing: @Composable () -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClickLabel = "Xem thông tin $name", onClick = onClick) else Modifier)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PlayerAvatar(name, photoUrl, number, Modifier.size(40.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            label?.let { PlayerMetadata(it) }
            Text(name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
            val identity = listOfNotNull(
                number?.let { "Số áo $it" },
                Fmt.position(position).takeIf { it.isNotBlank() },
                teamName?.takeIf { it.isNotBlank() },
            )
            if (identity.isNotEmpty()) PlayerMetadata(identity.joinToString(" · "))
            details?.takeIf { it.isNotBlank() }?.let { PlayerMetadata(it) }
        }
        trailing()
    }
}

@Composable
private fun PlayerMetadata(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun StandoutPlayerCard(stat: StandoutPlayer, showTeam: Boolean, onPlayer: (Long) -> Unit) {
    val player = stat.player
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        PlayerListItem(
            player.name, player.number, player.position, player.photoUrl,
            teamName = player.teamName.takeIf { showTeam },
            label = stat.label,
            details = listOfNotNull(stat.detail, stat.source).joinToString(" · "),
            onClick = player.id?.let { id -> { onPlayer(id) } },
        ) {
            if (stat.category == "rating") RatingBadge(stat.value)
            else Text(Fmt.number(stat.value), style = MaterialTheme.typography.titleLarge)
        }
    }
}
