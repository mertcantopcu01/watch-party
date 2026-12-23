package com.watchparty

import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.http.content.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.websocket.*
import io.ktor.utils.io.*
import io.ktor.websocket.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap
import kotlin.time.Duration.Companion.seconds

@Serializable
data class SyncMessage(
    val type: String, // "play", "pause", "seek", "change_video", "chat", "sync_state", "users"
    val time: Double = 0.0,
    val videoUrl: String = "",
    val isPlaying: Boolean = false,
    val sender: String = "",
    val text: String = "",
    val userCount: Int = 0,
    val users: List<String> = emptyList()
)

class RoomState {
    @Volatile var videoUrl: String = ""
    @Volatile var isPlaying: Boolean = false
    @Volatile var currentTime: Double = 0.0
    @Volatile var lastUpdatedMs: Long = System.currentTimeMillis()

    fun estimatedCurrentTime(): Double {
        if (!isPlaying) return currentTime
        val elapsedSec = (System.currentTimeMillis() - lastUpdatedMs) / 1000.0
        return currentTime + elapsedSec
    }

    fun update(isPlaying: Boolean? = null, time: Double? = null, videoUrl: String? = null) {
        if (videoUrl != null) this.videoUrl = videoUrl
        if (time != null) this.currentTime = time
        if (isPlaying != null) this.isPlaying = isPlaying
        this.lastUpdatedMs = System.currentTimeMillis()
    }
}

@Serializable
data class RoomSummary(
    val name: String,
    val userCount: Int,
    val hasPassword: Boolean
)

class Room(val password: String?) {
    val state = RoomState()
    val sessions = ConcurrentHashMap<DefaultWebSocketServerSession, String>()
}

fun main() {
    val port = System.getenv("PORT")?.toIntOrNull() ?: 8080
    embeddedServer(Netty, configure = {
        connector {
            this.port = port
            this.host = "0.0.0.0"
        }
        connectionGroupSize = 1
        workerGroupSize = 2
        callGroupSize = 2
    }, module = Application::module).start(wait = true)
}

fun Application.module() {
    install(ContentNegotiation) {
        json()
    }
    install(WebSockets) {
        pingPeriod = 15.seconds
        timeout = 30.seconds
        maxFrameSize = Long.MAX_VALUE
        masking = false
    }

    val defaultPassword = System.getenv("ROOM_PASSWORD")?.takeIf { it.isNotBlank() }
    val rooms = ConcurrentHashMap<String, Room>()
    val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    val httpClient = HttpClient.newBuilder()
        .followRedirects(HttpClient.Redirect.NORMAL)
        .connectTimeout(Duration.ofSeconds(15))
        .build()

    routing {
        get("/health") {
            call.respondText("OK", ContentType.Text.Plain)
        }

        get("/api/rooms") {
            val list = rooms.entries.mapNotNull { (name, room) ->
                val count = room.sessions.size
                if (count > 0) RoomSummary(name = name, userCount = count, hasPassword = room.password != null)
                else null
            }.sortedByDescending { it.userCount }
            call.respond(list)
        }

        get("/proxy") {
            val targetUrl = call.request.queryParameters["url"]
            if (targetUrl.isNullOrBlank() || (!targetUrl.startsWith("https://") && !targetUrl.startsWith("http://"))) {
                call.respond(HttpStatusCode.BadRequest, "Gecersiz URL")
                return@get
            }

            val reqBuilder = HttpRequest.newBuilder()
                .uri(URI.create(targetUrl))
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
                .timeout(Duration.ofSeconds(30))
                .GET()
            call.request.headers[HttpHeaders.Range]?.let { reqBuilder.header("Range", it) }

            val upstream = withContext(Dispatchers.IO) {
                httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofInputStream())
            }
            val status = HttpStatusCode.fromValue(upstream.statusCode())

            if (targetUrl.contains(".vtt", ignoreCase = true)) {
                call.response.headers.append(HttpHeaders.ContentType, "text/vtt; charset=utf-8")
            } else {
                upstream.headers().firstValue("content-type").ifPresent {
                    call.response.headers.append(HttpHeaders.ContentType, it)
                }
            }
            upstream.headers().firstValue("content-range").ifPresent {
                call.response.headers.append(HttpHeaders.ContentRange, it)
            }
            upstream.headers().firstValue("accept-ranges").ifPresent {
                call.response.headers.append(HttpHeaders.AcceptRanges, it)
            }
            upstream.headers().firstValue("content-length").ifPresent {
                call.response.headers.append(HttpHeaders.ContentLength, it)
            }

            try {
                call.respondBytesWriter(status = status) {
                    upstream.body().use { input ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = withContext(Dispatchers.IO) { input.read(buffer) }
                            if (read == -1) break
                            writeFully(buffer, 0, read)
                        }
                    }
                }
            } catch (e: CancellationException) {
                runCatching { upstream.body().close() }
                throw e
            } catch (_: Exception) {
                runCatching { upstream.body().close() }
            }
        }

        staticResources("/", "static") {
            default("index.html")
        }

        webSocket("/ws") {
            val roomName = call.request.queryParameters["room"]?.trim()?.lowercase()?.takeIf { it.isNotBlank() } ?: "genel"
            val password = call.request.queryParameters["password"]?.takeIf { it.isNotBlank() }
            val username = call.request.queryParameters["username"]?.takeIf { it.isNotBlank() } ?: "Misafir"

            val room = rooms.computeIfAbsent(roomName) {
                Room(password ?: defaultPassword)
            }

            if (room.password != null && password != room.password) {
                close(CloseReason(CloseReason.Codes.VIOLATED_POLICY, "Yanlis sifre"))
                return@webSocket
            }

            val sessions = room.sessions
            val roomState = room.state
            sessions[this] = username
            try {
                val userList = sessions.values.toList()
                // Send current room state to the newly joined user
                val initialState = SyncMessage(
                    type = "sync_state",
                    time = roomState.estimatedCurrentTime(),
                    videoUrl = roomState.videoUrl,
                    isPlaying = roomState.isPlaying,
                    userCount = sessions.size,
                    users = userList
                )
                send(json.encodeToString(initialState))

                // Notify everyone of updated user count and list
                val userCountMsg = json.encodeToString(
                    SyncMessage(type = "users", userCount = sessions.size, users = userList)
                )
                sessions.keys.forEach { runCatching { it.send(userCountMsg) } }

                for (frame in incoming) {
                    if (frame !is Frame.Text) continue
                    val msg = runCatching {
                        json.decodeFromString<SyncMessage>(frame.readText())
                    }.getOrNull() ?: continue

                    if (msg.type == "ping") continue

                    when (msg.type) {
                        "play" -> roomState.update(isPlaying = true, time = msg.time)
                        "pause" -> roomState.update(isPlaying = false, time = msg.time)
                        "seek" -> roomState.update(time = msg.time)
                        "change_video" -> roomState.update(
                            isPlaying = false,
                            time = 0.0,
                            videoUrl = msg.videoUrl
                        )
                    }

                    val outgoing = json.encodeToString(msg)
                    sessions.keys.forEach { session ->
                        if (session != this || msg.type == "chat" || msg.type == "change_video") {
                            runCatching { session.send(outgoing) }
                        }
                    }
                }
            } finally {
                sessions.remove(this)
                if (sessions.isEmpty()) {
                    rooms.remove(roomName, room)
                } else {
                    val userList = sessions.values.toList()
                    val userCountMsg = json.encodeToString(
                        SyncMessage(type = "users", userCount = sessions.size, users = userList)
                    )
                    sessions.keys.forEach { runCatching { it.send(userCountMsg) } }
                }
            }
        }
    }
}
