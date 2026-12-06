package vn.btl.fanbongda.ui.util

import java.util.Locale

/** Bản dịch dùng khi hiển thị. Giữ nguyên lý do do nguồn gửi nếu chưa có bản dịch. */
object AbsenceReason {
    private val translations = mapOf(
        "injury" to "Chấn thương",
        "injured" to "Chấn thương",
        "ankle injury" to "Chấn thương mắt cá chân",
        "knee injury" to "Chấn thương đầu gối",
        "foot injury" to "Chấn thương bàn chân",
        "leg injury" to "Chấn thương chân",
        "muscle injury" to "Chấn thương cơ",
        "hamstring injury" to "Chấn thương cơ đùi sau",
        "hamstring strain" to "Căng cơ đùi sau",
        "thigh injury" to "Chấn thương đùi",
        "hip injury" to "Chấn thương hông",
        "hip/thigh injury" to "Chấn thương vùng hông hoặc đùi",
        "groin injury" to "Chấn thương vùng háng",
        "calf injury" to "Chấn thương bắp chân",
        "achilles tendon injury" to "Chấn thương gân Achilles",
        "back injury" to "Chấn thương lưng",
        "shoulder injury" to "Chấn thương vai",
        "head injury" to "Chấn thương đầu",
        "concussion" to "Chấn động não",
        "knock" to "Chấn thương do va chạm",
        "broken leg" to "Gãy chân",
        "acl injury" to "Chấn thương dây chằng chéo trước",
        "cruciate ligament injury" to "Chấn thương dây chằng chéo",
        "illness" to "Bị ốm",
        "suspended" to "Treo giò",
        "suspension" to "Treo giò",
        "red card" to "Treo giò do thẻ đỏ",
        "red card suspension" to "Treo giò do thẻ đỏ",
        "yellow cards" to "Treo giò do tích lũy thẻ vàng",
        "yellow card suspension" to "Treo giò do tích lũy thẻ vàng",
        "rest" to "Được cho nghỉ",
        "rested" to "Được cho nghỉ",
        "international duty" to "Làm nhiệm vụ cùng đội tuyển quốc gia",
        "national team" to "Làm nhiệm vụ cùng đội tuyển quốc gia",
        "personal reasons" to "Lý do cá nhân",
        "not in squad" to "Không có tên trong danh sách đăng ký",
        "lack of fitness" to "Chưa đủ thể lực",
        "unknown" to "Chưa rõ lý do",
    )

    private val matchBan = Regex("""(?:suspended|suspension) (\d+) match(?:es)?""")

    fun display(raw: String?): String {
        val reason = raw?.trim().orEmpty()
        if (reason.isEmpty()) return "Chưa rõ lý do"
        val key = reason.lowercase(Locale.ROOT).replace('_', ' ')
        return translations[key]
            ?: matchBan.matchEntire(key)?.groupValues?.get(1)?.let { "Treo giò $it trận" }
            ?: reason
    }
}
