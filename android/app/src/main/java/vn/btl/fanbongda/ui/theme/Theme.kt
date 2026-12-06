package vn.btl.fanbongda.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

private val Pitch = Color(0xFF0B6E4F)
private val PitchDark = Color(0xFF6FD3A8)
private val AwayBlue = Color(0xFF2457A6)
private val AwayBlueDark = Color(0xFF9DBDF2)

private val LightColors = lightColorScheme(
    primary = Pitch,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFCDEFE0),
    onPrimaryContainer = Color(0xFF002117),
    secondary = AwayBlue,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFD9E4FA),
    onSecondaryContainer = Color(0xFF0A1C3A),
    tertiary = Color(0xFFB54708),
    background = Color(0xFFF7F9F8),
    surface = Color(0xFFF7F9F8),
    surfaceVariant = Color(0xFFE2E8E5),
    surfaceContainer = Color(0xFFEEF2F0),
    surfaceContainerLow = Color(0xFFF2F5F4),
    surfaceContainerHigh = Color(0xFFE8EDEB),
    error = Color(0xFFB3261E),
)

private val DarkColors = darkColorScheme(
    primary = PitchDark,
    onPrimary = Color(0xFF003828),
    primaryContainer = Color(0xFF00513A),
    onPrimaryContainer = Color(0xFFCDEFE0),
    secondary = AwayBlueDark,
    onSecondary = Color(0xFF0A2A5E),
    secondaryContainer = Color(0xFF23406F),
    tertiary = Color(0xFFFFB68A),
)

/** Màu ngữ nghĩa dùng chung (luôn đi kèm chữ/nhãn — không truyền nghĩa chỉ bằng màu, FR18). */
@Immutable
data class FanColors(
    val live: Color,
    val yellowCard: Color,
    val redCard: Color,
    val win: Color,
    val draw: Color,
    val loss: Color,
    val home: Color,
    val away: Color,
)

val LocalFanColors = staticCompositionLocalOf {
    FanColors(Color.Red, Color(0xFFF2C200), Color(0xFFD32F2F), Pitch, Color.Gray, Color(0xFFC62828), Pitch, AwayBlue)
}

private val AppTypography = Typography(
    titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, lineHeight = 28.sp),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, lineHeight = 22.sp),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
    labelLarge = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Medium, lineHeight = 20.sp),
)

@Composable
fun FanTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val scheme = if (darkTheme) DarkColors else LightColors
    val fan = FanColors(
        live = if (darkTheme) Color(0xFFFF8A80) else Color(0xFFD32F2F),
        yellowCard = Color(0xFFF2C200),
        redCard = Color(0xFFD32F2F),
        win = scheme.primary,
        draw = if (darkTheme) Color(0xFF9AA5A0) else Color(0xFF6B7672),
        loss = if (darkTheme) Color(0xFFFF8A80) else Color(0xFFC62828),
        home = scheme.primary,
        away = scheme.secondary,
    )
    androidx.compose.runtime.CompositionLocalProvider(LocalFanColors provides fan) {
        MaterialTheme(colorScheme = scheme, typography = AppTypography, content = content)
    }
}
