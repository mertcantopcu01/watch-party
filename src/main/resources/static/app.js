const joinModal = document.getElementById("join-modal");
const usernameInput = document.getElementById("username-input");
const passwordInput = document.getElementById("password-input");
const joinBtn = document.getElementById("join-btn");
const joinError = document.getElementById("join-error");

const connectionStatus = document.getElementById("connection-status");
const userCountEl = document.getElementById("user-count");
const videoUrlInput = document.getElementById("video-url-input");
const loadVideoBtn = document.getElementById("load-video-btn");
const video = document.getElementById("video-player");

const chatMessages = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");

let ws = null;
let username = "Misafir";
let isRemoteAction = false;

function connectWebSocket(password) {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${location.host}/ws?password=${encodeURIComponent(password)}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
        joinModal.classList.add("hidden");
        connectionStatus.textContent = "Bağlı";
        connectionStatus.className = "badge online";
        addSystemMessage("Odaya bağlandın!");
    };

    ws.onclose = (event) => {
        connectionStatus.textContent = "Bağlı değil";
        connectionStatus.className = "badge offline";
        if (event.code === 1008) {
            joinModal.classList.remove("hidden");
            joinError.textContent = "Oda şifresi yanlış!";
        } else {
            addSystemMessage("Bağlantı koptu. Sayfayı yenileyebilirsin.");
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
    return `/proxy?url=${encodeURIComponent(rawUrl)}`;
}

function handleIncomingMessage(msg) {
    if (msg.type === "users") {
        userCountEl.textContent = `${msg.userCount} kişi`;
        return;
    }

    if (msg.type === "chat") {
        addChatMessage(msg.sender, msg.text);
        return;
    }

    isRemoteAction = true;
    try {
        if (msg.type === "sync_state") {
            if (msg.videoUrl && videoUrlInput.value !== msg.videoUrl) {
                video.src = toProxyUrl(msg.videoUrl);
                videoUrlInput.value = msg.videoUrl;
            }
            if (Math.abs(video.currentTime - msg.time) > 1.5) {
                video.currentTime = msg.time;
            }
            if (msg.isPlaying) {
                video.play().catch(() => {});
            } else {
                video.pause();
            }
        } else if (msg.type === "change_video") {
            video.src = toProxyUrl(msg.videoUrl);
            videoUrlInput.value = msg.videoUrl;
            video.currentTime = 0;
            video.pause();
            addSystemMessage(`${msg.sender} yeni bir film yükledi.`);
        } else if (msg.type === "play") {
            if (Math.abs(video.currentTime - msg.time) > 1.0) {
                video.currentTime = msg.time;
            }
            video.play().catch(() => {});
        } else if (msg.type === "pause") {
            video.currentTime = msg.time;
            video.pause();
        } else if (msg.type === "seek") {
            if (Math.abs(video.currentTime - msg.time) > 1.0) {
                video.currentTime = msg.time;
            }
        }
    } finally {
        setTimeout(() => { isRemoteAction = false; }, 150);
    }
}

function sendSync(type, extra = {}) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type, sender: username, ...extra }));
}

joinBtn.addEventListener("click", () => {
    const name = usernameInput.value.trim();
    if (!name) {
        joinError.textContent = "Lütfen bir ad gir.";
        return;
    }
    username = name;
    joinError.textContent = "";
    connectWebSocket(passwordInput.value);
});

loadVideoBtn.addEventListener("click", () => {
    const url = videoUrlInput.value.trim();
    if (!url) return;
    sendSync("change_video", { videoUrl: url });
});

video.addEventListener("play", () => {
    if (!isRemoteAction) sendSync("play", { time: video.currentTime });
});

video.addEventListener("pause", () => {
    if (!isRemoteAction) sendSync("pause", { time: video.currentTime });
});

video.addEventListener("seeked", () => {
    if (!isRemoteAction) sendSync("seek", { time: video.currentTime });
});

chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    sendSync("chat", { text });
    chatInput.value = "";
});

function addChatMessage(sender, text) {
    const div = document.createElement("div");
    div.className = "chat-msg";
    div.innerHTML = `<span class="sender"></span><span class="text"></span>`;
    div.querySelector(".sender").textContent = sender + ":";
    div.querySelector(".text").textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addSystemMessage(text) {
    const div = document.createElement("div");
    div.className = "chat-msg system";
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}
