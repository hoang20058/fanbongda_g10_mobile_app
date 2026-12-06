package vn.btl.fanbongda.ui.util

/**
 * FR10 — giải thích chỉ số bằng tiếng Việt. Nội dung ổn định nên biên soạn sẵn, không cần gọi AI.
 */
object MetricGlossary {
    data class Entry(val label: String, val definition: String, val unit: String, val note: String? = null)

    private val entries = mapOf(
        "possession" to Entry(
            label = "Kiểm soát bóng",
            definition = "Tỉ lệ thời gian (hoặc số đường chuyền, tùy cách tính của nguồn dữ liệu) mà mỗi đội giữ bóng trong trận.",
            unit = "Phần trăm (%). Tổng của hai đội là 100%.",
            note = "Kiểm soát bóng nhiều hơn không đồng nghĩa với tạo ra nhiều cơ hội hơn.",
        ),
        "total_shots" to Entry(
            label = "Tổng cú sút",
            definition = "Mọi lần dứt điểm về phía khung thành đối phương: trúng đích, chệch ra ngoài và bị chặn.",
            unit = "Số lần.",
        ),
        "shots_on_target" to Entry(
            label = "Sút trúng đích",
            definition = "Cú sút đi vào khung thành hoặc sẽ vào nếu không bị thủ môn (hoặc cầu thủ cuối cùng) cản phá. Bàn thắng cũng được tính.",
            unit = "Số lần. Luôn nhỏ hơn hoặc bằng tổng cú sút.",
        ),
        "corners" to Entry(
            label = "Phạt góc",
            definition = "Số quả phạt góc đội được hưởng khi bóng đi hết đường biên ngang sau khi chạm cầu thủ đội phòng ngự.",
            unit = "Số lần.",
        ),
        "fouls" to Entry(
            label = "Phạm lỗi",
            definition = "Số lần trọng tài thổi phạt lỗi do cầu thủ của đội đó gây ra.",
            unit = "Số lần.",
        ),
        "yellow_cards" to Entry(
            label = "Thẻ vàng",
            definition = "Số thẻ vàng cầu thủ của đội nhận. Hai thẻ vàng trong một trận dẫn tới thẻ đỏ.",
            unit = "Số thẻ.",
        ),
        "red_cards" to Entry(
            label = "Thẻ đỏ",
            definition = "Số cầu thủ bị truất quyền thi đấu (thẻ đỏ trực tiếp hoặc do hai thẻ vàng). Đội phải chơi thiếu người.",
            unit = "Số thẻ.",
        ),
        "expected_goals" to Entry(
            label = "Bàn thắng kỳ vọng (xG)",
            definition = "Tổng khả năng thành bàn của các cơ hội mà đội tạo ra, theo mô hình của nguồn dữ liệu. " +
                "Mỗi cú sút được ước lượng từ 0 đến 1 dựa trên vị trí, góc sút, tình huống…; xG của đội là tổng các giá trị đó.",
            unit = "Số bàn thắng kỳ vọng (có thể là số thập phân, ví dụ 1,8).",
            note = "xG KHÔNG phải xác suất thắng trận. xG 1,8 so với 0,6 nghĩa là đội thứ nhất tạo ra các cơ hội có tổng chất lượng cao hơn.",
        ),
    )

    fun label(key: String): String = entries[key]?.label ?: key
    fun entry(key: String): Entry? = entries[key]

    /** Đơn vị hiển thị cạnh số liệu. */
    fun format(key: String, v: Double): String = when (key) {
        "possession" -> "${Fmt.number(v)}%"
        else -> Fmt.number(v)
    }
}
