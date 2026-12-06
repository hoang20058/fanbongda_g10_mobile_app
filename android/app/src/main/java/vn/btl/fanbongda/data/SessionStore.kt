package vn.btl.fanbongda.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first

private val Context.dataStore by preferencesDataStore(name = "session")

data class Session(val token: String, val user: User)

/** Lưu phiên đăng nhập (token JWT + thông tin người dùng) bằng DataStore. */
class SessionStore(private val context: Context) {
    private val tokenKey = stringPreferencesKey("token")
    private val userKey = stringPreferencesKey("user")
    private val _session = MutableStateFlow<Session?>(null)
    val session: StateFlow<Session?> = _session.asStateFlow()

    /** Token đọc đồng bộ cho interceptor HTTP / WebSocket. */
    @Volatile
    var token: String? = null
        private set

    suspend fun load() {
        val prefs = context.dataStore.data.first()
        val t = prefs[tokenKey]
        val u = prefs[userKey]?.let { runCatching { AppJson.decodeFromString(User.serializer(), it) }.getOrNull() }
        if (t != null && u != null) {
            token = t
            _session.value = Session(t, u)
        }
    }

    suspend fun save(token: String, user: User) {
        context.dataStore.edit {
            it[tokenKey] = token
            it[userKey] = AppJson.encodeToString(User.serializer(), user)
        }
        this.token = token
        _session.value = Session(token, user)
    }

    suspend fun updateUser(user: User) {
        val t = token ?: return
        save(t, user)
    }

    suspend fun clear() {
        context.dataStore.edit { it.clear() }
        token = null
        _session.value = null
    }
}
