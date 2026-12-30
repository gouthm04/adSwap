const audioFiles = document.getElementById("audioFiles");
const trackList = document.getElementById("trackList");
const trackEmpty = document.getElementById("trackEmpty");
const trackCount = document.getElementById("trackCount");
const uploadStatus = document.getElementById("uploadStatus");
const orderInputs = document.querySelectorAll('input[name="playOrder"]');

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i;

// Load the saved play order and the saved track list.
chrome.storage.local.get({ playOrder: "orderly" }, function (settings) {
    for (const input of orderInputs) {
        input.checked = input.value === settings.playOrder;
    }
});

loadTracks();

// Save the play order when the user picks one.
for (const input of orderInputs) {
    input.addEventListener("change", function () {
        if (input.checked) {
            chrome.storage.local.set({ playOrder: input.value });
        }
    });
}

function showStatus(text, type) {
    uploadStatus.textContent = text;
    uploadStatus.className = "upload-status";
    if (type === "ok") {
        uploadStatus.classList.add("upload-status-ok");
    } else if (type === "warn") {
        uploadStatus.classList.add("upload-status-warn");
    }
}

function formatSize(bytes) {
    if (typeof bytes !== "number" || bytes <= 0) {
        return "";
    }
    if (bytes < 1024 * 1024) {
        return Math.max(1, Math.round(bytes / 1024)) + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

// Upload one or more audio files.
audioFiles.addEventListener("change", async function () {
    const files = Array.from(audioFiles.files || []);

    if (files.length === 0) {
        return;
    }

    let added = 0;
    let skipped = 0;
    const addedNames = [];

    for (const file of files) {
        const isAudio =
            (file.type && file.type.startsWith("audio/")) ||
            AUDIO_EXT.test(file.name);

        if (!isAudio) {
            skipped++;
            continue;
        }

        try {
            await AudioStore.addTrack(file);
            added++;
            addedNames.push(file.name);
        } catch (error) {
            skipped++;
            console.error("[adSwap] Upload failed:", error);
        }
    }

    audioFiles.value = "";
    const tracks = await loadTracks();

    if (added > 0) {
        const names =
            addedNames.length <= 3
                ? addedNames.join(", ")
                : addedNames.slice(0, 3).join(", ") + " and " + (addedNames.length - 3) + " more";

        showStatus(
            "Saved " + added + (added === 1 ? " file" : " files") + ": " + names +
            ". Total saved tracks: " + tracks.length +
            (skipped > 0 ? ". Skipped " + skipped + " non-audio file(s)." : "."),
            "ok"
        );
    } else if (skipped > 0) {
        showStatus("No audio files added. Skipped " + skipped + " file(s).", "warn");
    }
});

async function loadTracks() {
    let tracks = [];

    try {
        tracks = await AudioStore.getTracks();
    } catch (error) {
        console.error("[adSwap] Could not read tracks:", error);
    }

    trackList.innerHTML = "";
    trackEmpty.hidden = tracks.length > 0;
    trackCount.textContent = tracks.length > 0
        ? tracks.length + (tracks.length === 1 ? " track saved" : " tracks saved")
        : "";

    for (const track of tracks) {
        const item = document.createElement("li");
        item.className = "track-item";

        const name = document.createElement("span");
        name.className = "track-name";
        name.textContent = track.name;
        name.title = track.name;

        const size = document.createElement("span");
        size.className = "track-size";
        size.textContent = formatSize(track.blob?.size);

        const remove = document.createElement("button");
        remove.className = "track-remove";
        remove.textContent = "\u00d7";
        remove.title = "Remove this track";
        remove.addEventListener("click", async function () {
            try {
                await AudioStore.deleteTrack(track.id);
            } catch (error) {
                console.error("[adSwap] Remove failed:", error);
            }
            const remaining = await loadTracks();
            showStatus("Removed " + track.name + ". Total saved tracks: " + remaining.length + ".", "ok");
        });

        item.append(name, size, remove);
        trackList.append(item);
    }

    return tracks;
}
