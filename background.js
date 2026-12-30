const WATCHDOG_ALARM = "adSwapWatchdog";
const SESSION_DEFAULTS = {
    mutedTabId: null,
    replacementPlaying: false,
    lastChangeAt: 0
};

// ---------------------------------------------------------------------------
// Session state helpers.
// The service worker can stop at any time. Keep the mute state in session
// storage so a restarted worker can still restore the Spotify tab.
// ---------------------------------------------------------------------------
async function readSessionState() {
    return chrome.storage.session.get(SESSION_DEFAULTS);
}

async function writeSessionState(partial) {
    return chrome.storage.session.set(Object.assign({}, partial, {
        lastChangeAt: Date.now()
    }));
}

async function ensureOffscreenDocument() {
    const activeContexts = await chrome.runtime.getContexts({
        contextTypes: ["OFFSCREEN_DOCUMENT"],
        documentUrls: [chrome.runtime.getURL("offscreen.html")]
    });

    if (activeContexts.length > 0) {
        return;
    }

    await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["AUDIO_PLAYBACK"],
        justification:
            "adSwap needs a hidden page to play replacement audio during Spotify advertisements."
    });
}

async function controlAudio(action) {
    try {
        await ensureOffscreenDocument();

        await chrome.runtime.sendMessage({
            action,
            target: "offscreen"
        });

        return true;
    } catch (error) {
        console.error("[adSwap] Audio error:", error);
        return false;
    }
}

// Ask the offscreen page if audio is really playing right now.
async function isAudioPlaying() {
    try {
        const contexts = await chrome.runtime.getContexts({
            contextTypes: ["OFFSCREEN_DOCUMENT"]
        });

        if (contexts.length === 0) {
            return false;
        }

        const response = await chrome.runtime.sendMessage({
            action: "GET_PLAYING",
            target: "offscreen"
        });

        return Boolean(response && response.playing);
    } catch (error) {
        return false;
    }
}

async function muteSpotifyTab(preferredTabId) {
    // Mute only one tab at a time. If adSwap already muted a tab, keep it.
    const state = await readSessionState();

    if (state.mutedTabId !== null) {
        console.log(
            "[adSwap] adSwap already muted a Spotify tab. No new mute:",
            state.mutedTabId
        );
        return false;
    }

    let spotifyTab = null;

    if (preferredTabId !== undefined) {
        // An ad was found in this tab (from the content script).
        try {
            spotifyTab = await chrome.tabs.get(preferredTabId);
        } catch (error) {
            spotifyTab = null;
        }
    } else {
        // Manual Play from the popup: mute only the tab that plays audio now.
        const tabs = await chrome.tabs.query({
            url: "https://open.spotify.com/*"
        });

        spotifyTab = tabs.find(tab => tab.audible) || null;
    }

    if (!spotifyTab || spotifyTab.id === undefined) {
        console.warn("[adSwap] No Spotify tab is playing audio. Nothing muted.");
        return false;
    }

    // Keep the user's own mute state. Never mute an already muted tab.
    if (spotifyTab.mutedInfo?.muted) {
        console.log("[adSwap] Spotify tab is already muted. Not muting again.");
        return false;
    }

    await chrome.tabs.update(spotifyTab.id, {
        muted: true
    });

    await writeSessionState({ mutedTabId: spotifyTab.id });
    console.log("[adSwap] Spotify tab muted:", spotifyTab.id);

    return true;
}

async function restoreSpotifyTab() {
    const state = await readSessionState();

    if (state.mutedTabId === null) {
        console.warn("[adSwap] No tab recorded for restoration");
        return;
    }

    const tabId = state.mutedTabId;

    try {
        // Read the tab first. It may be closed already.
        const tab = await chrome.tabs.get(tabId);

        if (tab.mutedInfo?.muted) {
            await chrome.tabs.update(tabId, {
                muted: false
            });
        }

        console.log("[adSwap] Spotify tab restored:", tabId);
    } catch (error) {
        console.warn("[adSwap] Could not restore tab:", error);
    } finally {
        await writeSessionState({ mutedTabId: null });
    }
}

// Safety net: if the tab is muted by adSwap and no audio is playing,
// unmute the tab again.
async function recoverMutedTab() {
    try {
        const state = await readSessionState();

        if (state.mutedTabId === null) {
            return;
        }

        // Give a new transition time to finish.
        if (Date.now() - state.lastChangeAt < 5000) {
            return;
        }

        if (await isAudioPlaying()) {
            return;
        }

        console.log(
            "[adSwap] Recovery: replacement audio is not playing. Restoring tab:",
            state.mutedTabId
        );

        await writeSessionState({ replacementPlaying: false });
        await restoreSpotifyTab();
    } catch (error) {
        console.error("[adSwap] Recovery failed:", error);
    }
}

// Stop audio when the Spotify tab that we muted is closed.
chrome.tabs.onRemoved.addListener(async (tabId) => {
    try {
        const state = await readSessionState();

        if (state.mutedTabId !== tabId) {
            return;
        }

        await writeSessionState({
            mutedTabId: null,
            replacementPlaying: false
        });
        await controlAudio("STOP_AUDIO");
    } catch (error) {
        console.error("[adSwap] Tab close handling failed:", error);
    }
});

// Check the tab mute state on a timer and on every worker start.
chrome.alarms.create(WATCHDOG_ALARM, { periodInMinutes: 0.5 });

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === WATCHDOG_ALARM) {
        recoverMutedTab();
    }
});

recoverMutedTab();

let transitionQueue = Promise.resolve();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") {
        return;
    }

    // Commands that this worker sends to the offscreen page.
    // Do not treat them as incoming requests.
    if (message.target === "offscreen") {
        return;
    }

    if (message.action === "GET_STATE") {
        readSessionState()
            .then((state) => sendResponse({ playing: state.replacementPlaying }))
            .catch(() => sendResponse({ playing: false }));
        return true;
    }

    if (message.action === "GET_PLAY_ORDER") {
        chrome.storage.local.get({ playOrder: "orderly" })
            .then((settings) => sendResponse({ playOrder: settings.playOrder }))
            .catch(() => sendResponse({ playOrder: "orderly" }));
        return true;
    }

    if (message.action === "SET_CURRENT_TRACK") {
        chrome.storage.local.set({
            currentTrack: message.name || ""
        }).catch(() => {});
        return;
    }

    // The offscreen page tells us when audio really started.
    if (message.action === "AUDIO_STARTED") {
        writeSessionState({ replacementPlaying: true }).catch(() => {});
        return;
    }

    if (message.action === "AUDIO_FAILED") {
        transitionQueue = transitionQueue
            .then(async () => {
                console.error("[adSwap] Replacement audio failed. Restoring Spotify.");
                await writeSessionState({ replacementPlaying: false });
                await restoreSpotifyTab();
            })
            .catch(() => {});
        return;
    }

    if (
        message.action !== "PLAY_AUDIO" &&
        message.action !== "STOP_AUDIO"
    ) {
        return;
    }

    // Content script messages come from the Spotify tab that has the ad.
    const senderTabId = sender.tab?.id;

    transitionQueue = transitionQueue
        .then(async () => {
            if (message.action === "PLAY_AUDIO") {
                await muteSpotifyTab(senderTabId);

                const ok = await controlAudio("PLAY_AUDIO");

                if (!ok) {
                    await writeSessionState({ replacementPlaying: false });
                    await restoreSpotifyTab();
                }
            } else {
                console.log("[adSwap background] Processing STOP_AUDIO");
                await controlAudio("STOP_AUDIO");
                await writeSessionState({ replacementPlaying: false });
                await restoreSpotifyTab();
            }
        })
        .catch(error => {
            console.error("[adSwap] Audio transition failed:", error);
        });
});
