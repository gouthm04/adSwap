console.log("[adSwap] Spotify detector started");

// ---------------------------------------------------------------------------
// Ad detection config.
// If Spotify changes its site, add or change the signals here.
// ---------------------------------------------------------------------------
const AD_CONFIG = {
    // Elements that only exist while an ad plays.
    selectors: [
        '[data-testid="ad-controls"]',
        '[data-testid="context-item-info-ad-subtitle"]',
        '[data-testid="context-item-info-ad-title"]',
        '[data-testid="ad-countdown-timer"]',
        '[data-testid="ad-link"]'
    ],
    // aria-label of the now-playing widget that means an ad.
    ariaLabelPattern:
        /\b(advertisement|advert|sponsored)\b|(广告|廣告|赞助|贊助|広告|광고|anuncio|publicit[eé]|werbung)/i,
    // href path of a link in the now-playing bar that means an ad.
    linkPattern: /\/(ad|ads|sponsored)\b/i,
    // Text in the now-playing bar that means an ad (last DOM fallback).
    textPattern: /\badvertisement\s*[·•]/i,
    // Media Session metadata (title, artist, album) that means an ad.
    mediaSessionPattern: /\b(advertisement|advert|sponsored|spotify ad)\b/i,
    // Page title that means an ad, for example "Advertisement · Spotify".
    pageTitlePattern:
        /^(advertisement|anuncio|publicidad|publicit[eé]|werbung|广告|廣告|広告|광고)\b/i
};

const NOW_PLAYING_BAR = 'aside[aria-label="Now playing bar"]';

let previousResult = "";
let previousAdState = false;
let adSwapEnabled = true;
let lastStatus = {
    connected: false,
    adDetected: false,
    title: "",
    playbackState: "Unknown"
};

// Receive messages from the popup.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "GET_STATUS") {
        sendResponse(lastStatus);
        return;
    }

    if (message.action !== "SET_ENABLED") {
        return;
    }

    adSwapEnabled = message.enabled;
    console.log("[adSwap] Received enabled setting:", adSwapEnabled);

    if (adSwapEnabled) {
        startDetection();
    } else {
        stopDetection();
    }
});

// Return the list of ad signals that are true right now.
// An empty list means no ad.
function getAdSignals(player) {
    const signals = [];

    for (const selector of AD_CONFIG.selectors) {
        if (document.querySelector(selector)) {
            signals.push("selector: " + selector);
        }
    }

    const widget = player.querySelector('[data-testid="now-playing-widget"]');
    const ariaLabel = widget?.getAttribute("aria-label") || "";

    if (AD_CONFIG.ariaLabelPattern.test(ariaLabel)) {
        signals.push("aria-label: " + ariaLabel);
    }

    for (const link of player.querySelectorAll("a[href]")) {
        const href = link.getAttribute("href") || "";

        if (AD_CONFIG.linkPattern.test(href)) {
            signals.push("link: " + href);
            break;
        }
    }

    const playerText = player.innerText || "";

    if (AD_CONFIG.textPattern.test(playerText)) {
        signals.push("player text");
    }

    const metadata = navigator.mediaSession?.metadata;
    const metaParts = [
        metadata?.title,
        metadata?.artist,
        metadata?.album
    ].filter(Boolean);

    for (const part of metaParts) {
        if (AD_CONFIG.mediaSessionPattern.test(part)) {
            signals.push("media session: " + part);
            break;
        }
    }

    if (AD_CONFIG.pageTitlePattern.test(document.title)) {
        signals.push("page title: " + document.title);
    }

    return signals;
}

function detectSpotifyContent() {
    const player = document.querySelector(NOW_PLAYING_BAR);

    if (!player) {
        if (lastStatus.connected) {
            lastStatus = {
                connected: false,
                adDetected: false,
                title: "",
                playbackState: "Unknown"
            };
        }
        return;
    }

    const signals = getAdSignals(player);
    const adDetected = signals.length > 0;

    if (adDetected !== previousAdState) {
        previousAdState = adDetected;

        if (adSwapEnabled) {
            chrome.runtime.sendMessage({
                action: adDetected ? "PLAY_AUDIO" : "STOP_AUDIO"
            }).catch(error => {
                console.error("[adSwap] Audio message failed:", error);
            });
        }

        console.log(
            "[adSwap] Ad detected:",
            adDetected,
            adDetected ? signals : ""
        );
    }

    const titleElement = player.querySelector(
        'span[data-encore-id="text"]'
    );

    const playPauseButton = player.querySelector(
        '[data-testid="control-button-playpause"]'
    );

    const title =
        titleElement?.innerText.trim() ||
        navigator.mediaSession?.metadata?.title ||
        "Unknown";
    const buttonLabel = playPauseButton?.getAttribute("aria-label");

    const playbackState =
        buttonLabel === "Pause" ? "Playing" :
        buttonLabel === "Play" ? "Paused" :
        "Unknown";

    lastStatus = {
        connected: true,
        adDetected,
        title,
        playbackState
    };

    const result = {
        title,
        playbackState,
        isAdvertisement: adDetected
    };

    const resultKey = JSON.stringify(result);

    if (resultKey !== previousResult) {
        console.log("[adSwap] Detection result:", result);
        previousResult = resultKey;
    }
}

let checkTimer = null;
let observer = null;

// Run one check soon. Many DOM changes in a row cause only one check.
function scheduleCheck() {
    if (checkTimer !== null) {
        return;
    }

    checkTimer = setTimeout(() => {
        checkTimer = null;
        detectSpotifyContent();
    }, 100);
}

const MEDIA_EVENTS = [
    "play",
    "playing",
    "pause",
    "ended",
    "emptied",
    "loadedmetadata",
    "durationchange"
];

function startDetection() {
    if (observer !== null) {
        return; // Already running
    }

    console.log("[adSwap] Detection started");

    observer = new MutationObserver(scheduleCheck);
    observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["aria-label", "href", "data-testid"]
    });

    // Media Session metadata can change without a DOM change.
    for (const eventName of MEDIA_EVENTS) {
        document.addEventListener(eventName, scheduleCheck, true);
    }

    detectSpotifyContent();
}

function stopDetection() {
    if (observer === null) {
        return; // Already stopped
    }

    observer.disconnect();
    observer = null;

    for (const eventName of MEDIA_EVENTS) {
        document.removeEventListener(eventName, scheduleCheck, true);
    }

    if (checkTimer !== null) {
        clearTimeout(checkTimer);
        checkTimer = null;
    }

    previousAdState = false;
    previousResult = "";

    console.log("[adSwap] Detection stopped");

    chrome.runtime.sendMessage({
        action: "STOP_AUDIO"
    }).catch(() => {});
}

// Start or stop detection based on the saved setting.
chrome.storage.local.get(
    { enabled: true },
    function (settings) {
        adSwapEnabled = settings.enabled;

        if (adSwapEnabled) {
            startDetection();
        } else {
            stopDetection();
        }
    }
);
