// Songs are kept on this device only, in IndexedDB.

const DB_NAME = 'songbook';
const DB_VERSION = 2;

// Also used by the service worker (sw.js keeps a copy of this).
export function upgradeDb(db, tx) {
  if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
  // Files shared to the app from Android's share menu wait here.
  if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { autoIncrement: true });
  // Attachments (Guitar Pro, PDF, pictures), kept apart so the song list stays light.
  if (!db.objectStoreNames.contains('files')) {
    const files = db.createObjectStore('files', { keyPath: 'id' });
    files.createIndex('songId', 'songId');
  }
  if (!db.objectStoreNames.contains('setlists')) db.createObjectStore('setlists', { keyPath: 'id' });
}

let dbPromise = null;

export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => upgradeDb(req.result, req.transaction);
      req.onsuccess = () => {
        const db = req.result;
        // Another tab or a new version wants to upgrade: let it.
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

// Runs fn in a transaction. fn gets the store, or the transaction itself
// when `whole` is true (for work across several stores).
function tx(store, mode, fn, whole = false) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const result = fn(whole ? t : t.objectStore(store));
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

// Deletes a song with its attachments and takes it out of every setlist.
export async function deleteSong(id) {
  await tx(['songs', 'files', 'setlists'], 'readwrite', (t) => {
    t.objectStore('songs').delete(id);
    const files = t.objectStore('files');
    files.index('songId').getAllKeys(id).onsuccess = (e) => { for (const k of e.target.result) files.delete(k); };
    const sets = t.objectStore('setlists');
    sets.getAll().onsuccess = (e) => {
      for (const set of e.target.result) {
        if (!set.songIds.includes(id)) continue;
        sets.put({ ...set, songIds: set.songIds.filter((x) => x !== id), updatedAt: Date.now() });
      }
    };
  }, true);
}

// ---------- Attachments ----------

/** Attachments of one song (their data stays a Blob until read). */
export function listFiles(songId) {
  return tx('files', 'readonly', (s) => s.index('songId').getAll(songId)).then((files) =>
    files.sort((a, b) => a.addedAt - b.addedAt)
  );
}

export function getFile(id) {
  return tx('files', 'readonly', (s) => s.get(id));
}

export function allFiles() {
  return tx('files', 'readonly', (s) => s.getAll());
}

/** Counts attachments per song: Map(songId -> {gp, pdf, image}). */
export async function fileCounts() {
  const out = new Map();
  for (const f of await allFiles()) {
    const c = out.get(f.songId) || {};
    c[f.kind] = (c[f.kind] || 0) + 1;
    out.set(f.songId, c);
  }
  return out;
}

export function putFile(file) {
  return tx('files', 'readwrite', (s) => s.put(file)).then(() => file);
}

export function putFiles(files) {
  return tx('files', 'readwrite', (s) => { for (const f of files) s.put(f); }).then(() => files.length);
}

export function deleteFile(id) {
  return tx('files', 'readwrite', (s) => s.delete(id));
}

// ---------- Setlists ----------

export function listSetlists() {
  return tx('setlists', 'readonly', (s) => s.getAll()).then((sets) =>
    sets.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
  );
}

export function getSetlist(id) {
  return tx('setlists', 'readonly', (s) => s.get(id));
}

export function putSetlist(set) {
  return tx('setlists', 'readwrite', (s) => s.put(set)).then(() => set);
}

export function putSetlists(sets) {
  return tx('setlists', 'readwrite', (s) => { for (const x of sets) s.put(x); }).then(() => sets.length);
}

export function deleteSetlist(id) {
  return tx('setlists', 'readwrite', (s) => s.delete(id));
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
