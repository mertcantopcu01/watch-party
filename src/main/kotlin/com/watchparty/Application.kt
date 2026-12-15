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
import io.ktor.websocket.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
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
    val userCount: Int = 0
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

fun main() {
    val port = System.getenv("PORT")?.toIntOrNull() ?: 8080
    embeddedServer(Netty, port = port, host = "0.0.0.0", module = Application::module)
        .start(wait = true)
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

    val roomPassword = System.getenv("ROOM_PASSWORD")?.takeIf { it.isNotBlank() }
    val sessions = ConcurrentHashMap.newKeySet<DefaultWebSocketServerSession>()
    val roomState = RoomState()
    val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    routing {
        get("/health") {
            call.respondText("OK", ContentType.Text.Plain)
        }

        staticResources("/", "static") {
            default("index.html")
        }

        webSocket("/ws") {
            val password = call.request.queryParameters["password"]
            if (roomPassword != null && password != roomPassword) {
                close(CloseReason(CloseReason.Codes.VIOLATED_POLICY, "Yanlis sifre"))
                return@webSocket
            }

            sessions.add(this)
            try {
                // Send current room state to the newly joined user
                val initialState = SyncMessage(
                    type = "sync_state",
                    time = roomState.estimatedCurrentTime(),
                    videoUrl = roomState.videoUrl,
                    isPlaying = roomState.isPlaying,
                    userCount = sessions.size
                )
                send(json.encodeToString(initialState))

                // Notify everyone of updated user count
                val userCountMsg = json.encodeToString(
                    SyncMessage(type = "users", userCount = sessions.size)
                )
                sessions.forEach { it.send(userCountMsg) }

                for (frame in incoming) {
                    if (frame !is Frame.Text) continue
                    val msg = runCatching {
                        json.decodeFromString<SyncMessage>(frame.readText())
                    }.getOrNull() ?: continue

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
                    sessions.forEach { session ->
                        if (session != this || msg.type == "chat" || msg.type == "change_video") {
                            runCatching { session.send(outgoing) }
                        }
                    }
                }
            } finally {
                sessions.remove(this)
                val userCountMsg = json.encodeToString(
                    SyncMessage(type = "users", userCount = sessions.size)
                )
                sessions.forEach { runCatching { it.send(userCountMsg) } }
            }
        }
    }
}
