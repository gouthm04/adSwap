const toggle = document.getElementById("enabled");
const playButton = document.getElementById("playAudio");
const stopButton = document.getElementById("stopAudio");
const manageAudio = document.getElementById("manageAudio");
const currentTrack = document.getElementById("currentTrack");

const enabledState = document.getElementById("enabledState");
const tabState = document.getElementById("tabState");
const adState = document.getElementById("adState");
const audioState = document.getElementById("audioState");
const trackTitle = document.getElementById("trackTitle");
const playbackState = document.getElementById("playbackState");

const POLL_INTERVAL = 500;
let pollTimer = null;

function setPill(element, text, type) {
    element.textContent = text;
    element.className = "pill " + type;
}

function updateEnabledState(enabled) {
    setPill(enabledState, enabled ? "On" : "Off", enabled ? "pill-on" : "pill-off");

    if (!enabled) {
        setPill(adState, "No", "pill-off");
        trackTitle.textContent = "\u2014";
        playbackState.textContent = "Extension is off";
    }
}

// Read the saved settings when the popup opens.
chrome.storage.local.get(
    { enabled: true },
    function (settings) {
        toggle.checked = settings.enabled;
        updateEnabledState(settings.enabled);
        refresh();
        pollTimer = setInterval(refresh, POLL_INTERVAL);
    }
);

// Save the setting whenever the checkbox changes.
toggle.addEventListener("change", function () {
    const enabled = toggle.checked;

    chrome.storage.local.set({ enabled: enabled });
    updateEnabledState(enabled);

    // Tell content scripts in every Spotify tab that the setting changed.
    chrome.tabs.query(
        { url: "https://open.spotify.com/*" },
        function (tabs) {
            for (const tab of tabs) {
                chrome.tabs.sendMessage(tab.id, {
                    action: "SET_ENABLED",
                    enabled: enabled
                }).catch(() => {});
            }
        }
    );

    refresh();
});

// Open the full-page audio manager in a new tab.
// A file picker inside a popup can close the popup or crash Chrome.
manageAudio.addEventListener("click", function () {
    chrome.tabs.create({ url: chrome.runtime.getURL("audio.html") });
});

playButton.addEventListener("click", async () => {
    try {
        await chrome.runtime.sendMessage({
            action: "PLAY_AUDIO"
        });
    } catch (error) {
        console.error("Failed to send play request:", error);
    }
    refresh();
});

stopButton.addEventListener("click", async () => {
    try {
        await chrome.runtime.sendMessage({
            action: "STOP_AUDIO"
        });
    } catch (error) {
        console.error("Failed to send stop request:", error);
    }
    refresh();
});

window.addEventListener("pagehide", function () {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
});

async function refresh() {
    const enabled = toggle.checked;

    updateEnabledState(enabled);

    // Background state: is the replacement audio playing?
    let playing = false;
    try {
        const backgroundState = await chrome.runtime.sendMessage({
            action: "GET_STATE"
        });

        playing = Boolean(backgroundState && backgroundState.playing);

        if (playing) {
            setPill(audioState, "Playing", "pill-on");
        } else {
            setPill(audioState, "Stopped", "pill-off");
        }
    } catch (error) {
        setPill(audioState, "Stopped", "pill-off");
    }

    // Which uploaded track or built-in track is playing now?
    let currentName = "";
    try {
        const stored = await chrome.storage.local.get({ currentTrack: "" });
        currentName = stored.currentTrack || "";
    } catch (error) {
        currentName = "";
    }

    if (playing && currentName) {
        currentTrack.textContent = "Playing: " + currentName;
    } else if (playing) {
        currentTrack.textContent = "Playing";
    } else {
        currentTrack.textContent = "No track playing";
    }

    // Find a Spotify tab and ask the content script for its state.
    let tabs = [];
    try {
        tabs = await chrome.tabs.query({
            url: "https://open.spotify.com/*"
        });
    } catch (error) {
        tabs = [];
    }

    const spotifyTab = tabs.find(tab => tab.active) || tabs[0];

    if (!spotifyTab || spotifyTab.id === undefined) {
        setPill(tabState, "Not found", "pill-off");
        if (enabled) {
            setPill(adState, "No", "pill-off");
            trackTitle.textContent = "\u2014";
            playbackState.textContent = "Open Spotify Web Player";
        }
        return;
    }

    setPill(tabState, "Connected", "pill-on");

    if (!enabled) {
        return;
    }

    try {
        const status = await chrome.tabs.sendMessage(spotifyTab.id, {
            action: "GET_STATUS"
        });

        if (!status || !status.connected) {
            setPill(adState, "No", "pill-off");
            trackTitle.textContent = "\u2014";
            playbackState.textContent = "Spotify player not found. Refresh the tab.";
            return;
        }

        setPill(
            adState,
            status.adDetected ? "Yes" : "No",
            status.adDetected ? "pill-warn" : "pill-off"
        );
        trackTitle.textContent = status.title || "\u2014";
        playbackState.textContent = status.playbackState || "Unknown";
    } catch (error) {
        // The content script is not ready on this tab yet.
        setPill(adState, "No", "pill-off");
        trackTitle.textContent = "\u2014";
        playbackState.textContent = "Refresh the Spotify tab";
    }
}
