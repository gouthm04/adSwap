// Shared IndexedDB store for user uploaded audio files.
// Used by popup.js (upload, list, delete) and offscreen.js (playback).
const AudioStore = (() => {
    const DB_NAME = "adswap-audio";
    const DB_VERSION = 1;
    const STORE_NAME = "tracks";

    function openDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onupgradeneeded = () => {
                const db = request.result;

                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, {
                        keyPath: "id",
                        autoIncrement: true
                    });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function runRequest(mode, action) {
        return openDB().then((db) => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, mode);
            const store = tx.objectStore(STORE_NAME);
            const request = action(store);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            tx.oncomplete = () => db.close();
            tx.onabort = () => reject(tx.error);
        }));
    }

    return {
        // Save one File object. The file stays in the browser, not in storage.
        addTrack(file) {
            return runRequest("readwrite", (store) => store.add({
                name: file.name,
                blob: file,
                addedAt: Date.now()
            }));
        },

        // Get all tracks in the order they were added.
        getTracks() {
            return runRequest("readonly", (store) => store.getAll());
        },

        deleteTrack(id) {
            return runRequest("readwrite", (store) => store.delete(id));
        }
    };
})();
