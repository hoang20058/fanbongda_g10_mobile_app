package vn.btl.fanbongda.ui.util

import vn.btl.fanbongda.data.MatchEvent

/**
 * FR14 (mức P0): chuyển các trường sự kiện ĐÃ XÁC NHẬN từ nguồn thành câu dễ đọc.
 * Không suy diễn nguyên nhân phạm lỗi, người bị phạm lỗi hay nội dung VAR khi nguồn không ghi rõ.
 * Lý do (nếu có) luôn được ghi "theo nguồn".
 */
object EventText {
    data class Text(val icon: String, val title: String, val lines: List<String>)

    private val reasonMap = mapOf(
        "foul" to "phạm lỗi",
        "argument" to "phản ứng trọng tài",
        "time wasting" to "trì hoãn thời gian",
        "unsportsmanlike conduct" to "hành vi phi thể thao",
        "handball" to "để bóng chạm tay",
        "simulation" to "ngã vờ",
        "diving" to "ngã vờ",
        "offside" to "việt vị",
        "roughing" to "chơi thô bạo",
        "violent conduct" to "hành vi bạo lực",
        "serious foul play" to "phạm lỗi nghiêm trọng",
        "professional foul last man" to "phạm lỗi chiến thuật khi là người cuối cùng",
        "dangerous play" to "chơi nguy hiểm",
    )

    private fun reason(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val key = raw.trim().lowercase()
        return reasonMap[key] ?: raw.trim()
    }

    /** Lấy phần lý do sau dấu "-" trong nhãn VAR của nguồn, ví dụ "Goal Disallowed - offside". */
    private fun varReason(raw: String?): String? {
        val part = raw?.substringAfter(" - ", "")?.takeIf { it.isNotBlank() } ?: return null
        return reason(part)
    }

    fun describe(e: MatchEvent): Text {
        val player = e.playerName ?: "Chưa rõ cầu thủ"
        return when (e.type) {
            "GOAL" -> when (e.detail) {
                "PENALTY_GOAL" -> Text("⚽", "Bàn thắng (phạt đền)", listOf(player))
                "OWN_GOAL" -> Text("⚽", "Phản lưới nhà", listOf(player))
                "MISSED_PENALTY" -> Text("✕", "Sút hỏng phạt đền", listOf(player))
                else -> Text("⚽", "Bàn thắng", listOfNotNull(player, e.assistName?.let { "Kiến tạo: $it" }))
            }
            "CARD" -> {
                val r = reason(e.comment)?.let { "Lý do theo nguồn: $it" }
                when (e.detail) {
                    "SECOND_YELLOW" -> Text("🟨🟥", "Thẻ vàng thứ hai — bị truất quyền thi đấu", listOfNotNull(player, r))
                    "RED" -> Text("🟥", "Thẻ đỏ", listOfNotNull(player, r))
                    else -> Text("🟨", "Thẻ vàng", listOfNotNull(player, r))
                }
            }
            "SUBST" -> if (e.detail == "SUBST_IN_OUT") {
                Text("⇄", "Thay người", listOfNotNull("Vào sân: $player", e.assistName?.let { "Rời sân: $it" }))
            } else {
                // Nguồn không nêu rõ chiều vào/ra → hiển thị trung lập
                Text("⇄", "Thay người", listOf(listOfNotNull(e.playerName, e.assistName).joinToString(" ⇄ ")))
            }
            "VAR" -> {
                val r = varReason(e.detailRaw)?.let { "Lý do theo nguồn: $it" }
                when (e.detail) {
                    "VAR_CHECK" -> Text("VAR", "VAR đang kiểm tra", listOfNotNull(
                        if (e.detailRaw?.contains("goal", ignoreCase = true) == true) "Kiểm tra bàn thắng" else e.detailRaw,
                    ))
                    "VAR_GOAL_CANCELLED" -> Text("VAR", "VAR: bàn thắng không được công nhận", listOfNotNull(e.playerName, r))
                    "VAR_GOAL_CONFIRMED" -> Text("VAR", "VAR: công nhận bàn thắng", listOfNotNull(e.playerName))
                    "VAR_PENALTY_CONFIRMED" -> Text("VAR", "VAR: xác nhận quả phạt đền", listOfNotNull(e.playerName))
                    "VAR_PENALTY_CANCELLED" -> Text("VAR", "VAR: hủy quả phạt đền", listOfNotNull(e.playerName, r))
                    "VAR_CARD_CHANGED" -> Text("VAR", "VAR: thay đổi quyết định thẻ phạt", listOfNotNull(e.playerName))
                    else -> Text("VAR", "VAR", listOfNotNull(e.detailRaw, e.playerName))
                }
            }
            else -> Text("•", e.detailRaw ?: e.type, listOfNotNull(e.playerName))
        }
    }

    /** Câu đầy đủ, dùng cho mô tả trợ năng (đọc màn hình). */
    fun sentence(e: MatchEvent, teamName: String?): String {
        val t = describe(e)
        val team = teamName?.let { " ($it)" } ?: ""
        val cancelled = if (e.isCancelled) ". Sự kiện đã bị hủy theo cập nhật của nguồn" else ""
        return "Phút ${Fmt.minute(e.minute, e.extraMinute)}: ${t.title}$team — ${t.lines.joinToString(", ")}$cancelled"
    }
}
