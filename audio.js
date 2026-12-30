const audioFiles = document.getElementById("audioFiles");
const trackList = document.getElementById("trackList");
const trackEmpty = document.getElementById("trackEmpty");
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

// Upload one or more audio files.
audioFiles.addEventListener("change", async function () {
    const files = Array.from(audioFiles.files || []);

    if (files.length === 0) {
        return;
    }

    for (const file of files) {
        const isAudio =
            (file.type && file.type.startsWith("audio/")) ||
            AUDIO_EXT.test(file.name);

        if (!isAudio) {
            continue;
        }

        try {
            await AudioStore.addTrack(file);
        } catch (error) {
            console.error("[adSwap] Upload failed:", error);
        }
    }

    audioFiles.value = "";
    await loadTracks();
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

    for (const track of tracks) {
        const item = document.createElement("li");
        item.className = "track-item";

        const name = document.createElement("span");
        name.className = "track-name";
        name.textContent = track.name;
        name.title = track.name;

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
            loadTracks();
        });

        item.append(name, remove);
        trackList.append(item);
    }
}
