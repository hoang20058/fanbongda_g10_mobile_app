package vn.btl.fanbongda.ui.util

import vn.btl.fanbongda.data.FixtureStatus
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Định dạng thời gian theo múi giờ thiết bị (FR04: backend lưu UTC, hiển thị theo thiết bị). */
object Fmt {
    val vi: Locale = Locale.forLanguageTag("vi-VN")
    private val time = DateTimeFormatter.ofPattern("HH:mm", vi)
    private val timeSec = DateTimeFormatter.ofPattern("HH:mm:ss", vi)
    private val dayMonth = DateTimeFormatter.ofPattern("dd/MM", vi)
    private val full = DateTimeFormatter.ofPattern("dd/MM/yyyy", vi)
    private val dateTime = DateTimeFormatter.ofPattern("HH:mm, dd/MM/yyyy", vi)

    fun zone(): ZoneId = ZoneId.systemDefault()

    fun parse(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

    fun time(iso: String?): String = parse(iso)?.atZone(zone())?.format(time) ?: "--:--"
    fun timeWithSeconds(iso: String?): String = parse(iso)?.atZone(zone())?.format(timeSec) ?: "--:--:--"
    fun dateTime(iso: String?): String = parse(iso)?.atZone(zone())?.format(dateTime) ?: "—"
    fun date(iso: String?): String = parse(iso)?.atZone(zone())?.format(full) ?: "—"
    fun localDate(iso: String?): LocalDate? = parse(iso)?.atZone(zone())?.toLocalDate()

    fun weekday(d: LocalDate): String = when (d.dayOfWeek.value) {
        1 -> "T2"
        2 -> "T3"
        3 -> "T4"
        4 -> "T5"
        5 -> "T6"
        6 -> "T7"
        else -> "CN"
    }

    /** Nhãn ngày cho dải chọn ngày: "Hôm nay", "Hôm qua", "Ngày mai" hoặc "T3 24/11". */
    fun dayLabel(d: LocalDate, today: LocalDate = LocalDate.now(zone())): String = when (d) {
        today -> "Hôm nay"
        today.minusDays(1) -> "Hôm qua"
        today.plusDays(1) -> "Ngày mai"
        else -> "${weekday(d)} ${d.format(dayMonth)}"
    }

    fun shortDate(d: LocalDate): String = "${weekday(d)}, ${d.format(full)}"

    fun shortDateOf(iso: String?): String = localDate(iso)?.let { "${weekday(it)} ${it.format(dayMonth)}" } ?: "—"

    private val nf: NumberFormat = NumberFormat.getNumberInstance(vi).apply { maximumFractionDigits = 2 }

    /** Số liệu: số nguyên in gọn, số thập phân dùng dấu phẩy kiểu Việt Nam (xG 1,8). */
    fun number(v: Double): String = if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else nf.format(v)

    fun minute(minute: Int, extra: Int?): String = if (extra != null && extra > 0) "$minute+$extra'" else "$minute'"

    /** Nhãn trạng thái trận bằng tiếng Việt. */
    fun statusLabel(s: FixtureStatus): String = when (s.code) {
        "TBD" -> "Chưa xác định giờ"
        "NS" -> "Sắp diễn ra"
        "1H" -> "Hiệp 1"
        "HT" -> "Nghỉ giữa hiệp"
        "2H" -> "Hiệp 2"
        "ET" -> "Hiệp phụ"
        "BT" -> "Nghỉ trước hiệp phụ"
        "P" -> "Đá luân lưu"
        "SUSP" -> "Tạm dừng"
        "INT" -> "Gián đoạn"
        "LIVE" -> "Đang diễn ra"
        "FT" -> "Kết thúc"
        "AET" -> "Kết thúc sau hiệp phụ"
        "PEN" -> "Kết thúc sau luân lưu"
        "AWD" -> "Xử thắng"
        "WO" -> "Đối thủ bỏ cuộc"
        "PST" -> "Hoãn"
        "CANC" -> "Hủy"
        "ABD" -> "Bỏ dở"
        else -> s.code
    }

    /** Ô thời gian/trạng thái ngắn trong danh sách trận. */
    fun statusShort(s: FixtureStatus, kickoffAt: String): String = when {
        s.code == "HT" -> "HT"
        s.isLive && s.elapsed != null -> minute(s.elapsed, s.extra)
        s.isLive -> "Trực tiếp"
        s.code == "FT" -> "KT"
        s.code == "AET" -> "KT (HP)"
        s.code == "PEN" -> "KT (LL)"
        s.isFinished -> "KT"
        s.code == "PST" -> "Hoãn"
        s.code == "CANC" -> "Hủy"
        s.code == "ABD" -> "Bỏ dở"
        s.code == "TBD" -> "Chưa rõ"
        else -> time(kickoffAt)
    }

    /** Vị trí cầu thủ (mã của nguồn) → tiếng Việt. */
    fun position(p: String?): String = when (p) {
        "G", "Goalkeeper" -> "Thủ môn"
        "D", "Defender" -> "Hậu vệ"
        "M", "Midfielder" -> "Tiền vệ"
        "F", "Attacker" -> "Tiền đạo"
        null -> ""
        else -> p
    }

    /** Điểm cầu thủ một chữ số thập phân kiểu Việt Nam (7,3). */
    fun rating(r: Double): String = String.format(vi, "%.1f", r)

    /** Thời điểm đăng tin: "vừa xong", "12 phút trước", "3 giờ trước", quá 1 ngày thì ghi ngày giờ. */
    fun relative(iso: String?): String {
        val t = parse(iso) ?: return "—"
        val mins = (System.currentTimeMillis() - t.toEpochMilli()) / 60_000
        return when {
            mins < 1 -> "vừa xong"
            mins < 60 -> "$mins phút trước"
            mins < 24 * 60 -> "${mins / 60} giờ trước"
            else -> dateTime(iso)
        }
    }

    fun ageAgo(iso: String?): String {
        val t = parse(iso) ?: return "—"
        val secs = (System.currentTimeMillis() - t.toEpochMilli()) / 1000
        return when {
            secs < 10 -> "vừa xong"
            secs < 60 -> "$secs giây trước"
            secs < 3600 -> "${secs / 60} phút trước"
            else -> dateTime(iso)
        }
    }
}
