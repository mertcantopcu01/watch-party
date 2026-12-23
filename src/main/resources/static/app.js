const lobbyScreen = document.getElementById("lobby-screen");
const appContainer = document.getElementById("app-container");
const openCreateModalBtn = document.getElementById("open-create-modal-btn");
const closeModalBtn = document.getElementById("close-modal-btn");
const modalTitle = document.getElementById("modal-title");
const joinModal = document.getElementById("join-modal");
const usernameInput = document.getElementById("username-input");
const roomInput = document.getElementById("room-input");
const passwordInput = document.getElementById("password-input");
const joinBtn = document.getElementById("join-btn");
const joinError = document.getElementById("join-error");
const openRoomsList = document.getElementById("open-rooms-list");
const refreshRoomsBtn = document.getElementById("refresh-rooms-btn");

function openModal(mode, presetRoom = "") {
    joinError.textContent = "";
    if (mode === "join") {
        modalTitle.textContent = `🎬 ${presetRoom} Odasına Katıl`;
        roomInput.value = presetRoom;
        roomInput.readOnly = true;
        joinBtn.textContent = "Odaya Katıl";
    } else {
        modalTitle.textContent = "🎬 Oda Oluştur";
        roomInput.value = "";
        roomInput.readOnly = false;
        joinBtn.textContent = "Oda Oluştur";
    }
    passwordInput.value = "";
    joinModal.classList.remove("hidden");
    if (!usernameInput.value.trim()) usernameInput.focus();
    else if (mode === "create") roomInput.focus();
    else passwordInput.focus();
}

openCreateModalBtn.addEventListener("click", () => openModal("create"));
closeModalBtn.addEventListener("click", () => joinModal.classList.add("hidden"));

async function loadOpenRooms() {
    try {
        const res = await fetch("/api/rooms");
        const rooms = await res.json();
        if (!Array.isArray(rooms) || rooms.length === 0) {
            openRoomsList.innerHTML = `<div class="empty-lobby">Şu an açık oda yok. Sağ üstteki <strong>+ Oda Oluştur</strong> butonuna basarak yeni bir oda açabilirsin.</div>`;
            return;
        }
        openRoomsList.innerHTML = "";
        rooms.forEach((r) => {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "room-card";
            card.innerHTML = `
                <div class="room-card-top">
                    <span>🎬 ${r.name.replace(/</g, "&lt;")}</span>
                    <span>${r.hasPassword ? "🔒" : "🔓"}</span>
                </div>
                <div class="room-card-bottom">
                    <span>👥 ${r.userCount} kişi izliyor</span>
                    <span style="color:#fb7185;font-weight:600;">Katıl →</span>
                </div>
            `;
            card.addEventListener("click", () => openModal("join", r.name));
            openRoomsList.appendChild(card);
        });
    } catch (_) {
        openRoomsList.innerHTML = `<div class="empty-lobby">Odalar alınamadı, tekrar dene.</div>`;
    }
}

refreshRoomsBtn.addEventListener("click", loadOpenRooms);
loadOpenRooms();

const connectionStatus = document.getElementById("connection-status");
const userCountEl = document.getElementById("user-count");
const usersDropdown = document.getElementById("users-dropdown");
const videoUrlInput = document.getElementById("video-url-input");
const subtitleUrlInput = document.getElementById("subtitle-url-input");
const subtitleTrack = document.getElementById("subtitle-track");
const loadVideoBtn = document.getElementById("load-video-btn");
const video = document.getElementById("video-player");
const ytPlayerContainer = document.getElementById("yt-player");

const chatMessages = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const cinemaBtn = document.getElementById("cinema-btn");
const cinemaExitBtn = document.getElementById("cinema-exit-btn");
const seekBackBtn = document.getElementById("seek-back-btn");
const seekFwdBtn = document.getElementById("seek-fwd-btn");

let ws = null;
let username = "Misafir";
let lastRoom = "genel";
let lastPassword = "";
let heartbeatTimer = null;
let reconnectTimer = null;
let isRemoteAction = false;
let currentMode = "mp4"; // "mp4" | "youtube"
let ytPlayer = null;
let ytReady = false;
let pendingYtVideoId = null;

function extractYouTubeId(url) {
    if (!url) return null;
    const match = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
}

window.onYouTubeIframeAPIReady = function () {
    ytReady = true;
    if (pendingYtVideoId) {
        initOrLoadYouTube(pendingYtVideoId);
        pendingYtVideoId = null;
    }
};

function initOrLoadYouTube(videoId) {
    if (!ytReady) {
        pendingYtVideoId = videoId;
        return;
    }
    if (ytPlayer) {
        ytPlayer.cueVideoById(videoId);
        return;
    }
    ytPlayer = new YT.Player("yt-player", {
        videoId: videoId,
        playerVars: { rel: 0, modestbranding: 1 },
        events: {
            onStateChange: (event) => {
                if (isRemoteAction) return;
                const t = ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0;
                if (event.data === YT.PlayerState.PLAYING) {
                    sendSync("play", { time: t });
                } else if (event.data === YT.PlayerState.PAUSED) {
                    sendSync("pause", { time: t });
                }
            }
        }
    });
}

function loadMedia(rawUrl) {
    const ytId = extractYouTubeId(rawUrl);
    if (ytId) {
        currentMode = "youtube";
        video.pause();
        video.classList.add("hidden");
        ytPlayerContainer.classList.remove("hidden");
        initOrLoadYouTube(ytId);
    } else {
        currentMode = "mp4";
        if (ytPlayer && ytPlayer.pauseVideo) ytPlayer.pauseVideo();
        ytPlayerContainer.classList.add("hidden");
        video.classList.remove("hidden");
        video.src = toProxyUrl(rawUrl);
    }
}

function getActiveTime() {
    if (currentMode === "youtube" && ytPlayer && ytPlayer.getCurrentTime) {
        return ytPlayer.getCurrentTime() || 0;
    }
    return video.src ? (video.currentTime || 0) : -1;
}

function connectWebSocket(room, password) {
    lastRoom = room;
    lastPassword = password;
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${location.host}/ws?room=${encodeURIComponent(room)}&password=${encodeURIComponent(password)}&username=${encodeURIComponent(username)}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
        joinModal.classList.add("hidden");
        lobbyScreen.classList.add("hidden");
        appContainer.classList.remove("hidden");
        connectionStatus.textContent = "Bağlı";
        connectionStatus.className = "badge online";
        addSystemMessage("Odaya bağlandın!");
        heartbeatTimer = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "ping", sender: username }));
            }
        }, 20000);
    };

    ws.onclose = (event) => {
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        connectionStatus.textContent = "Bağlı değil";
        connectionStatus.className = "badge offline";
        if (event.code === 1008) {
            joinModal.classList.remove("hidden");
            joinError.textContent = "Oda şifresi yanlış!";
        } else {
            addSystemMessage("Bağlantı koptu, yeniden bağlanılıyor...");
            reconnectTimer = setTimeout(() => {
                connectWebSocket(lastRoom, lastPassword);
            }, 2000);
        }
    };

    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        handleIncomingMessage(msg);
    };
}

function toProxyUrl(rawUrl) {
    if (!rawUrl) return "";
    if (rawUrl.startsWith("/proxy?")) return rawUrl;
    if (rawUrl.includes("mertcantopcu.com.tr")) return rawUrl;
    return `/proxy?url=${encodeURIComponent(rawUrl)}`;
}

function updateUsersUI(count, users) {
    userCountEl.textContent = `${count} kişi ▾`;
    if (Array.isArray(users) && users.length > 0) {
        usersDropdown.innerHTML = users.map(u => `<div>👤 ${u.replace(/</g, "&lt;")}</div>`).join("");
    }
}

function handleIncomingMessage(msg) {
    if (msg.type === "ping" || msg.type === "pong") {
        return;
    }

    if (msg.type === "users") {
        updateUsersUI(msg.userCount, msg.users);
        return;
    }

    if (msg.type === "chat") {
        addChatMessage(msg.sender, msg.text, msg.time);
        return;
    }

    if (msg.type === "change_subtitle") {
        subtitleUrlInput.value = msg.text || "";
        subtitleTrack.src = msg.text ? toProxyUrl(msg.text) : "";
        if (video.textTracks && video.textTracks[0]) {
            video.textTracks[0].mode = msg.text ? "showing" : "disabled";
        }
        return;
    }

    isRemoteAction = true;
    try {
        if (msg.type === "sync_state") {
            updateUsersUI(msg.userCount, msg.users);
            if (msg.videoUrl) {
                if (videoUrlInput.value !== msg.videoUrl) {
                    loadMedia(msg.videoUrl);
                    videoUrlInput.value = msg.videoUrl;
                }
                if (currentMode === "youtube" && ytPlayer && ytPlayer.seekTo) {
                    ytPlayer.seekTo(msg.time, true);
                    if (msg.isPlaying) ytPlayer.playVideo();
                    else ytPlayer.pauseVideo();
                } else {
                    if (Math.abs(video.currentTime - msg.time) > 1.5) {
                        video.currentTime = msg.time;
                    }
                    if (msg.isPlaying) video.play().catch(() => {});
                    else video.pause();
                }
            }
        } else if (msg.type === "change_video") {
            loadMedia(msg.videoUrl);
            videoUrlInput.value = msg.videoUrl;
            if (currentMode === "mp4") {
                video.currentTime = 0;
                video.pause();
            }
            enterCinemaMode();
            addSystemMessage(`${msg.sender} yeni bir film yükledi.`);
        } else if (msg.type === "play") {
            if (currentMode === "youtube" && ytPlayer && ytPlayer.playVideo) {
                if (Math.abs((ytPlayer.getCurrentTime() || 0) - msg.time) > 1.5) ytPlayer.seekTo(msg.time, true);
                ytPlayer.playVideo();
            } else {
                if (Math.abs(video.currentTime - msg.time) > 1.0) video.currentTime = msg.time;
                video.play().catch(() => {});
            }
            addSystemMessage(`${msg.sender} videoyu başlattı.`);
        } else if (msg.type === "pause") {
            if (currentMode === "youtube" && ytPlayer && ytPlayer.pauseVideo) {
                ytPlayer.seekTo(msg.time, true);
                ytPlayer.pauseVideo();
            } else {
                video.currentTime = msg.time;
                video.pause();
            }
            addSystemMessage(`${msg.sender} videoyu durdurdu.`);
        } else if (msg.type === "seek") {
            if (currentMode === "youtube" && ytPlayer && ytPlayer.seekTo) {
                ytPlayer.seekTo(msg.time, true);
            } else if (Math.abs(video.currentTime - msg.time) > 1.0) {
                video.currentTime = msg.time;
            }
        }
    } finally {
        setTimeout(() => { isRemoteAction = false; }, 200);
    }
}

function sendSync(type, extra = {}) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type, sender: username, ...extra }));
}

joinBtn.addEventListener("click", () => {
    const name = usernameInput.value.trim();
    const room = roomInput.value.trim() || "genel";
    if (!name) {
        joinError.textContent = "Lütfen bir ad gir.";
        return;
    }
    username = name;
    joinError.textContent = "";
    connectWebSocket(room, passwordInput.value);
});

loadVideoBtn.addEventListener("click", () => {
    const url = videoUrlInput.value.trim();
    if (!url) return;
    sendSync("change_video", { videoUrl: url });
    const subUrl = subtitleUrlInput.value.trim();
    if (subUrl) {
        sendSync("change_subtitle", { text: subUrl });
    }
});

video.addEventListener("play", () => {
    if (!isRemoteAction) {
        sendSync("play", { time: video.currentTime });
        addSystemMessage(`${username} videoyu başlattı.`);
    }
});

video.addEventListener("pause", () => {
    if (!isRemoteAction) {
        sendSync("pause", { time: video.currentTime });
        addSystemMessage(`${username} videoyu durdurdu.`);
    }
});

video.addEventListener("seeked", () => {
    if (!isRemoteAction) sendSync("seek", { time: video.currentTime });
});

function enterCinemaMode() {
    document.body.classList.add("cinema-mode");
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().then(() => {
            if (screen.orientation && screen.orientation.lock) {
                screen.orientation.lock("landscape").catch(() => {});
            }
        }).catch(() => {});
    }
}

function exitCinemaMode() {
    document.body.classList.remove("cinema-mode");
    if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (_) {}
    }
    if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
    }
}

chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    sendSync("chat", { text, time: getActiveTime() });
    chatInput.value = "";
});

userCountEl.addEventListener("click", (e) => {
    e.stopPropagation();
    usersDropdown.classList.toggle("hidden");
});

document.addEventListener("click", () => {
    usersDropdown.classList.add("hidden");
});

cinemaBtn.addEventListener("click", () => {
    if (document.body.classList.contains("cinema-mode")) exitCinemaMode();
    else enterCinemaMode();
});

cinemaExitBtn.addEventListener("click", exitCinemaMode);

document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) {
        document.body.classList.remove("cinema-mode");
    }
});

function seekBy(deltaSeconds) {
    const current = getActiveTime();
    if (current < 0) return;
    const target = Math.max(0, current + deltaSeconds);
    if (currentMode === "youtube" && ytPlayer && ytPlayer.seekTo) {
        ytPlayer.seekTo(target, true);
    } else {
        video.currentTime = target;
    }
    sendSync("seek", { time: target });
}

seekBackBtn.addEventListener("click", () => seekBy(-5));
seekFwdBtn.addEventListener("click", () => seekBy(5));

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        exitCinemaMode();
    } else if (document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        if (e.key === "ArrowLeft") {
            e.preventDefault();
            seekBy(-5);
        } else if (e.key === "ArrowRight") {
            e.preventDefault();
            seekBy(5);
        }
    }
});

function formatVideoTime(seconds) {
    if (seconds === undefined || seconds === null || seconds < 0 || isNaN(seconds)) return "";
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, "0");
    const ss = String(secs).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

function addChatMessage(sender, text, videoTime) {
    const div = document.createElement("div");
    div.className = "chat-msg flash-green";
    const timeStr = formatVideoTime(videoTime);
    div.innerHTML = `${timeStr ? `<span class="timestamp">[${timeStr}]</span>` : ""}<span class="sender"></span><span class="text"></span>`;
    div.querySelector(".sender").textContent = sender + ":";
    div.querySelector(".text").textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    setTimeout(() => div.classList.remove("flash-green"), 1000);
}

function addSystemMessage(text) {
    const div = document.createElement("div");
    div.className = "chat-msg system";
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}
