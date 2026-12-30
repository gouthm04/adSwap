const player = document.getElementById("player");
const DEFAULT_SRC = "audio/Timberlake.mp3";
const DEFAULT_NAME = "Built-in track";

let activeObjectUrl = null;
let lastTrackId = null;
let queueRunning = false;

console.log("[adSwap offscreen] Audio player ready");

async function getPlayOrder() {
    try {
        const settings = await chrome.storage.local.get({ playOrder: "orderly" });
        return settings.playOrder === "random" ? "random" : "orderly";
    } catch (error) {
        return "orderly";
    }
}

function setCurrentTrack(name) {
    chrome.storage.local.set({ currentTrack: name }).catch(() => {});
}

function releaseObjectUrl() {
    if (activeObjectUrl !== null) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
    }
}

// Choose the next track for the chosen play order.
function pickTrack(tracks, order) {
    if (tracks.length === 0) {
        return null;
    }

    if (tracks.length === 1) {
        return tracks[0];
    }

    if (order === "random") {
        let index = Math.floor(Math.random() * tracks.length);

        // Do not play the same track twice in a row.
        if (tracks[index].id === lastTrackId) {
            index = (index + 1) % tracks.length;
        }

        return tracks[index];
    }

    // Orderly: play the track after the last one, and start again at the end.
    const currentIndex = tracks.findIndex((track) => track.id === lastTrackId);
    return tracks[(currentIndex + 1) % tracks.length];
}

async function playNext() {
    let tracks = [];

    try {
        tracks = await AudioStore.getTracks();
    } catch (error) {
        console.error("[adSwap offscreen] Could not read tracks:", error);
    }

    // Stop was requested while we were reading the track list.
    if (!queueRunning) {
        return;
    }

    const order = await getPlayOrder();
    const track = pickTrack(tracks, order);

    if (track) {
        releaseObjectUrl();
        activeObjectUrl = URL.createObjectURL(track.blob);
        lastTrackId = track.id;
        player.src = activeObjectUrl;
        player.currentTime = 0;
        setCurrentTrack(track.name);
    } else {
        releaseObjectUrl();
        player.src = DEFAULT_SRC;
        player.currentTime = 0;
        setCurrentTrack(DEFAULT_NAME);
    }

    try {
        await player.play();
    } catch (error) {
        console.error("[adSwap offscreen] Playback failed:", error);

        // If an uploaded track fails, fall back to the built-in track.
        if (track && queueRunning) {
            releaseObjectUrl();
            player.src = DEFAULT_SRC;
            setCurrentTrack(DEFAULT_NAME);
            player.play().catch((fallbackError) => {
                console.error("[adSwap offscreen] Fallback failed:", fallbackError);
            });
        }
    }
}

function stopPlayback() {
    player.pause();
    player.currentTime = 0;
    setCurrentTrack("");
}

// During a long ad break, play the next track when one ends.
player.addEventListener("ended", () => {
    if (queueRunning) {
        playNext();
    }
});

chrome.runtime.onMessage.addListener((message) => {
    // Only handle commands forwarded by background.js.
    if (message.target !== "offscreen") {
        return;
    }

    if (message.action === "PLAY_AUDIO") {
        queueRunning = true;
        playNext();
    }

    if (message.action === "STOP_AUDIO") {
        queueRunning = false;
        stopPlayback();
    }
});
