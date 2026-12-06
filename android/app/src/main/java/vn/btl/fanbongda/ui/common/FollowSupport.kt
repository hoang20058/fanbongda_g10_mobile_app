package vn.btl.fanbongda.ui.common

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.data.CompetitionRef
import vn.btl.fanbongda.data.PlayerRef
import vn.btl.fanbongda.data.TeamRef
import vn.btl.fanbongda.ui.LocalAppContainer
import vn.btl.fanbongda.ui.Nav

/**
 * FR02 — theo dõi / bỏ theo dõi đội và giải. Khách được mời đăng nhập vì danh sách
 * yêu thích được đồng bộ theo tài khoản.
 */
class FollowController(
    val isFollowingTeam: (Long) -> Boolean,
    val isFollowingCompetition: (Long) -> Boolean,
    val toggleTeam: (TeamRef) -> Unit,
    val toggleCompetition: (CompetitionRef) -> Unit,
    val isFollowingPlayer: (Long) -> Boolean = { false },
    val togglePlayer: (PlayerRef) -> Unit = {},
)

@Composable
fun rememberFollowController(snackbar: SnackbarHostState, nav: Nav): FollowController {
    val account = LocalAppContainer.current.account
    val follows by account.follows.collectAsStateWithLifecycle()
    val session by account.session.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()

    fun askLogin() = scope.launch {
        val r = snackbar.showSnackbar("Đăng nhập để theo dõi và nhận thông báo", actionLabel = "Đăng nhập", duration = SnackbarDuration.Short)
        if (r == SnackbarResult.ActionPerformed) nav.login()
    }

    return remember(follows, session) {
        FollowController(
            isFollowingTeam = { id -> follows.teams.any { it.id == id } },
            isFollowingCompetition = { id -> follows.competitions.any { it.id == id } },
            toggleTeam = { team ->
                if (session == null) askLogin()
                else scope.launch {
                    val now = !follows.teams.any { it.id == team.id }
                    when (val r = account.setFollowTeam(team, now)) {
                        is ApiResult.Ok -> snackbar.showSnackbar(if (now) "Đã theo dõi ${team.name}" else "Đã bỏ theo dõi ${team.name}")
                        is ApiResult.Err -> snackbar.showSnackbar(r.message)
                    }
                }
            },
            toggleCompetition = { c ->
                if (session == null) askLogin()
                else scope.launch {
                    val now = !follows.competitions.any { it.id == c.id }
                    when (val r = account.setFollowCompetition(c, now)) {
                        is ApiResult.Ok -> snackbar.showSnackbar(if (now) "Đã theo dõi ${c.name}" else "Đã bỏ theo dõi ${c.name}")
                        is ApiResult.Err -> snackbar.showSnackbar(r.message)
                    }
                }
            },
            isFollowingPlayer = { id -> follows.players.any { it.id == id } },
            togglePlayer = { p ->
                if (session == null) askLogin()
                else scope.launch {
                    val now = !follows.players.any { it.id == p.id }
                    when (val r = account.setFollowPlayer(p, now)) {
                        is ApiResult.Ok -> snackbar.showSnackbar(if (now) "Đã theo dõi ${p.name}" else "Đã bỏ theo dõi ${p.name}")
                        is ApiResult.Err -> snackbar.showSnackbar(r.message)
                    }
                }
            },
        )
    }
}
