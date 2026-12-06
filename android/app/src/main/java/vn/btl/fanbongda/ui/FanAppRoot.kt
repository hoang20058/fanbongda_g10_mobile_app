package vn.btl.fanbongda.ui

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Newspaper
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.SportsSoccer
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import kotlinx.coroutines.flow.StateFlow
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.ui.competition.CompetitionScreen
import vn.btl.fanbongda.ui.explore.ExploreScreen
import vn.btl.fanbongda.ui.favorites.FavoritesScreen
import vn.btl.fanbongda.ui.match.MatchDetailScreen
import vn.btl.fanbongda.ui.matches.MatchesScreen
import vn.btl.fanbongda.ui.news.ArticleScreen
import vn.btl.fanbongda.ui.news.NewsScreen
import vn.btl.fanbongda.ui.player.PlayerScreen
import vn.btl.fanbongda.ui.player.PlayerDossierScreen
import vn.btl.fanbongda.ui.profile.LoginScreen
import vn.btl.fanbongda.ui.profile.NotificationSettingsScreen
import vn.btl.fanbongda.ui.profile.OnboardingScreen
import vn.btl.fanbongda.ui.profile.ProfileScreen
import vn.btl.fanbongda.ui.profile.RegisterScreen
import vn.btl.fanbongda.ui.team.TeamScreen

val LocalAppContainer = staticCompositionLocalOf<AppContainer> { error("Chưa cung cấp AppContainer") }

/** Tạo ViewModel có tham số mà không cần framework DI. */
@Composable
inline fun <reified VM : ViewModel> appViewModel(key: String? = null, noinline create: (AppContainer) -> VM): VM {
    val container = LocalAppContainer.current
    return viewModel(key = key, initializer = { create(container) })
}

object Routes {
    const val MATCHES = "matches"
    const val EXPLORE = "explore"
    const val NEWS = "news"
    const val FAVORITES = "favorites"
    const val PROFILE = "profile"
    const val LOGIN = "login"
    const val REGISTER = "register"
    const val ONBOARDING = "onboarding"
    const val NOTIFICATION_SETTINGS = "notification-settings"
    fun match(id: Long) = "match/$id"
    fun team(id: Long) = "team/$id"
    fun competition(id: Long) = "competition/$id"
    fun player(id: Long) = "player/$id"
    fun playerDossier(id: Long) = "player/$id/profile"
    fun article(id: Long) = "article/$id"
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(Routes.MATCHES, "Trận đấu", Icons.Filled.SportsSoccer),
    Tab(Routes.NEWS, "Tin tức", Icons.Filled.Newspaper),
    Tab(Routes.EXPLORE, "Khám phá", Icons.Filled.Explore),
    Tab(Routes.FAVORITES, "Yêu thích", Icons.Filled.Star),
    Tab(Routes.PROFILE, "Cá nhân", Icons.Filled.Person),
)

/** Điều hướng dùng chung cho các màn hình. */
class Nav(private val nav: NavHostController) {
    fun back() = nav.popBackStack()
    fun match(id: Long) = nav.navigate(Routes.match(id)) { launchSingleTop = true }
    fun team(id: Long) = nav.navigate(Routes.team(id)) { launchSingleTop = true }
    fun competition(id: Long) = nav.navigate(Routes.competition(id)) { launchSingleTop = true }
    fun player(id: Long) = nav.navigate(Routes.player(id)) { launchSingleTop = true }
    fun playerDossier(id: Long) = nav.navigate(Routes.playerDossier(id)) { launchSingleTop = true }
    fun article(id: Long) = nav.navigate(Routes.article(id)) { launchSingleTop = true }
    fun route(route: String) = nav.navigate(route) { launchSingleTop = true }
    fun login() = nav.navigate(Routes.LOGIN) { launchSingleTop = true }
    fun register() = nav.navigate(Routes.REGISTER) { launchSingleTop = true }
    fun notificationSettings() = nav.navigate(Routes.NOTIFICATION_SETTINGS) { launchSingleTop = true }
    fun tab(route: String) = nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }

    /** Sau đăng ký: chọn đội/giải yêu thích (có thể bỏ qua). */
    fun afterRegister() = nav.navigate(Routes.ONBOARDING) { popUpTo(Routes.PROFILE) }
    fun afterLogin() = nav.popBackStack(Routes.LOGIN, inclusive = true)
    fun finishOnboarding() = nav.navigate(Routes.FAVORITES) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = false }
        launchSingleTop = true
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FanAppRoot(pendingRoute: StateFlow<String?>, onPendingHandled: () -> Unit) {
    val navController = rememberNavController()
    val nav = remember(navController) { Nav(navController) }
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route
    val showBottomBar = tabs.any { it.route == currentRoute }

    // Chạm thông báo → mở đúng trận hoặc bài viết
    val pending by pendingRoute.collectAsState()
    LaunchedEffect(pending) {
        pending?.let {
            nav.route(it)
            onPendingHandled()
        }
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            if (showBottomBar) {
                NavigationBar {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = currentRoute == tab.route,
                            onClick = { nav.tab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = Routes.MATCHES,
            modifier = Modifier.padding(padding).consumeWindowInsets(padding),
        ) {
            composable(Routes.MATCHES) { MatchesScreen(nav) }
            composable(Routes.EXPLORE) { ExploreScreen(nav) }
            composable(Routes.NEWS) { NewsScreen(nav) }
            composable(Routes.FAVORITES) { FavoritesScreen(nav) }
            composable(Routes.PROFILE) { ProfileScreen(nav) }
            composable(Routes.LOGIN) { LoginScreen(nav) }
            composable(Routes.REGISTER) { RegisterScreen(nav) }
            composable(Routes.ONBOARDING) { OnboardingScreen(nav) }
            composable(Routes.NOTIFICATION_SETTINGS) { NotificationSettingsScreen(nav) }
            composable("match/{id}", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                MatchDetailScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
            composable("team/{id}", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                TeamScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
            composable("competition/{id}", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                CompetitionScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
            composable("player/{id}", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                PlayerScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
            composable("player/{id}/profile", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                PlayerDossierScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
            composable("article/{id}", arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
                ArticleScreen(entry.arguments?.getLong("id") ?: 0L, nav)
            }
        }
    }
}
