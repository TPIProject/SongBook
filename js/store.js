// Songs are kept on this device only, in IndexedDB.

const DB_NAME = 'songbook';
const DB_VERSION = 1;

let dbPromise = null;

export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
        // Files shared to the app from Android's share menu wait here.
        if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        const result = fn(s);
        t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function listSongs() {
  return tx('songs', 'readonly', (s) => s.getAll()).then((songs) =>
    songs
      .map((s) => (Array.isArray(s.tags) ? s : { ...s, tags: [] }))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
  );
}

export function getSong(id) {
  return tx('songs', 'readonly', (s) => s.get(id));
}

export function putSong(song) {
  return tx('songs', 'readwrite', (s) => s.put(song)).then(() => song);
}

export function deleteSong(id) {
  return tx('songs', 'readwrite', (s) => s.delete(id));
}

// Takes the files waiting in the share inbox, emptying it.
export async function takeInbox() {
  const items = await tx('inbox', 'readonly', (s) => s.getAll());
  if (items.length) await tx('inbox', 'readwrite', (s) => s.clear());
  return items;
}

// Saves many songs in one go (used by backup import).
export function putSongs(songs) {
  return tx('songs', 'readwrite', (s) => { for (const song of songs) s.put(song); }).then(() => songs.length);
}

// Asks the browser to keep the library even when the device is low on space.
export async function askPersistent() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
