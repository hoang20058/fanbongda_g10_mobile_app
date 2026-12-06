package vn.btl.fanbongda.data

import android.os.SystemClock
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.Proxy
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Dùng chung địa chỉ LAN cho REST và WebSocket, tìm lại khi mất kết nối. */
class LanBackendDiscovery(private val fallback: HttpUrl) : Interceptor {
    private val probe = OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .callTimeout(600, TimeUnit.MILLISECONDS)
        .build()
    private var backend: HttpUrl? = null
    private var nextDiscoveryAt = 0L

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val origin = request.url
        if (origin.scheme != fallback.scheme || origin.host != fallback.host || origin.port != fallback.port) {
            return chain.proceed(request)
        }
        val target = resolve()
        val url = origin.newBuilder().host(target.host).port(target.port).build()
        try {
            return chain.proceed(request.newBuilder().url(url).build())
        } catch (error: IOException) {
            if (!chain.call().isCanceled()) invalidate(target)
            throw error
        }
    }

    @Synchronized
    private fun resolve(): HttpUrl {
        backend?.let { return it }
        if (SystemClock.elapsedRealtime() < nextDiscoveryAt) return fallback
        backend = try {
            discover()
        } catch (_: IOException) {
            null
        }
        nextDiscoveryAt = SystemClock.elapsedRealtime() + 5_000
        return backend ?: fallback
    }

    @Synchronized
    private fun invalidate(target: HttpUrl) {
        if (backend == target) {
            backend = null
            nextDiscoveryAt = 0
        }
    }

    private fun discover(): HttpUrl? {
        val nonce = UUID.randomUUID().toString().replace("-", "")
        val message = "FANTHETHAO_DISCOVER_V1 $nonce".toByteArray(Charsets.US_ASCII)
        val prefix = "FANTHETHAO_BACKEND_V1 $nonce "
        val destinations = mutableSetOf(InetAddress.getByName("255.255.255.255"))
        val interfaces = NetworkInterface.getNetworkInterfaces()
        while (interfaces != null && interfaces.hasMoreElements()) {
            val network = interfaces.nextElement()
            if (!network.isUp || network.isLoopback || network.isPointToPoint) continue
            network.interfaceAddresses.mapNotNullTo(destinations) { it.broadcast }
        }

        DatagramSocket().use { socket ->
            socket.broadcast = true
            for (destination in destinations) {
                try {
                    socket.send(DatagramPacket(message, message.size, destination, DISCOVERY_PORT))
                } catch (_: IOException) {
                    // Một giao diện mạng không gửi được broadcast, thử các giao diện còn lại.
                }
            }
            val deadline = SystemClock.elapsedRealtime() + 1_500
            val buffer = ByteArray(128)
            val seen = mutableSetOf<HttpUrl>()
            while (SystemClock.elapsedRealtime() < deadline) {
                socket.soTimeout = (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(1).toInt()
                val reply = DatagramPacket(buffer, buffer.size)
                socket.receive(reply)
                if (reply.port != DISCOVERY_PORT) continue
                val text = String(reply.data, reply.offset, reply.length, Charsets.US_ASCII)
                if (!text.startsWith(prefix)) continue
                val port = text.removePrefix(prefix).toIntOrNull()?.takeIf { it in 1..65535 } ?: continue
                val host = reply.address.hostAddress ?: continue
                val url = fallback.newBuilder().host(host).port(port).build()
                if (seen.add(url) && isBackend(url)) return url
            }
        }
        return null
    }

    private fun isBackend(url: HttpUrl): Boolean {
        val health = url.newBuilder().encodedPath("/health").query(null).build()
        return try {
            probe.newCall(Request.Builder().url(health).build()).execute().use { response ->
                response.isSuccessful && response.header("X-Fanthethao-Backend") == "fanthethao-v1"
            }
        } catch (_: IOException) {
            false
        }
    }

    private companion object {
        const val DISCOVERY_PORT = 30303
    }
}
