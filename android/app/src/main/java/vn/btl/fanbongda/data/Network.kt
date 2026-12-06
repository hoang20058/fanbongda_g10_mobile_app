package vn.btl.fanbongda.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException

/** Kết quả gọi API đã quy đổi lỗi thành thông báo tiếng Việt cho người dùng. */
sealed interface ApiResult<out T> {
    data class Ok<T>(val data: T) : ApiResult<T>
    data class Err(val message: String, val code: Int? = null, val offline: Boolean = false) : ApiResult<Nothing>
}

val AppJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
    isLenient = true
}

const val OFFLINE_MESSAGE = "Không thể kết nối máy chủ. Kiểm tra kết nối mạng hoặc địa chỉ backend."

fun Response<*>.orThrow() {
    if (!isSuccessful) throw HttpException(this)
}

/** Gọi API an toàn: không bao giờ ném lỗi ra UI (trừ khi coroutine bị hủy). */
suspend fun <T> safeCall(block: suspend () -> T): ApiResult<T> = try {
    ApiResult.Ok(block())
} catch (e: CancellationException) {
    throw e
} catch (e: HttpException) {
    val raw = try {
        e.response()?.errorBody()?.string()
    } catch (_: Exception) {
        null
    }
    val msg = raw?.let {
        try {
            AppJson.parseToJsonElement(it).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
        } catch (_: Exception) {
            null
        }
    }
    ApiResult.Err(
        msg ?: when (e.code()) {
            401 -> "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại"
            404 -> "Không tìm thấy dữ liệu"
            429 -> "Bạn thao tác quá nhanh, vui lòng thử lại sau"
            in 500..599 -> "Máy chủ đang gặp sự cố, vui lòng thử lại"
            else -> "Có lỗi xảy ra (mã ${e.code()})"
        },
        e.code(),
    )
} catch (e: IOException) {
    ApiResult.Err(OFFLINE_MESSAGE, offline = true)
} catch (e: Exception) {
    ApiResult.Err("Dữ liệu nhận được không hợp lệ: ${e.message ?: e::class.simpleName}")
}
