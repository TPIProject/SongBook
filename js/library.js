// Library logic: search, tags, export and import of the whole library.
// No DOM or IndexedDB here, so it runs in Node for tests.

import { parseSong, songInfo } from './parser.js';

export const EXPORT_FORMAT = 'songbook-library';
export const EXPORT_VERSION = 2; // 2 adds attachments and setlists

// Lower case, no accents, ё -> е, so "Ёлка" finds "елка" and "Café" finds "cafe".
export function normalize(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[’'`´]/g, "'")
    .replace(/\s+/g, ' ');
}

// The words of a song without chords, tabs or headers.
export function lyricsText(text) {
  const { items } = parseSong(text);
  const out = [];
  for (const it of items) {
    if (it.type === 'line' && it.lyric) out.push(it.lyric.replace(/\|/g, ' '));
    else if (it.type === 'bars' && it.withLyrics) out.push(it.bars.map((b) => b.lyric).join(' '));
    else if (it.type === 'comment' && it.text) out.push(it.text);
  }
  return out.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

// Search data for one song, computed once and reused while typing.
const indexCache = new Map();
export function songIndex(song) {
  const stamp = song.updatedAt || song.importedAt || 0;
  const hit = indexCache.get(song.id);
  if (hit && hit.stamp === stamp && hit.text === song.text) return hit;
  const lyrics = lyricsText(song.text);
  const entry = {
    stamp,
    text: song.text,
    title: normalize(song.title),
    artist: normalize(song.artist),
    album: normalize(song.album),
    tags: normalize((song.tags || []).join(' ')),
    lyrics,
    lyricsNorm: normalize(lyrics),
  };
  indexCache.set(song.id, entry);
  return entry;
}

function snippet(lyrics, lyricsNorm, word) {
  // normalize() keeps one character per character for almost all text, so
  // the position found in the normalized lyrics fits the original too. If
  // the lengths differ, fall back to the normalized text.
  const source = lyrics.length === lyricsNorm.length ? lyrics : lyricsNorm;
  const at = lyricsNorm.indexOf(word);
  if (at < 0) return null;
  const lineStart = source.lastIndexOf('\n', at) + 1;
  let lineEnd = source.indexOf('\n', at);
  if (lineEnd < 0) lineEnd = source.length;
  let start = lineStart;
  let end = lineEnd;
  // Long lines: keep about 70 characters around the match.
  if (end - start > 80) {
    start = Math.max(lineStart, at - 30);
    end = Math.min(lineEnd, at + word.length + 40);
  }
  return {
    before: (start > lineStart ? '…' : '') + source.slice(start, at),
    match: source.slice(at, at + word.length),
    after: source.slice(at + word.length, end) + (end < lineEnd ? '…' : ''),
  };
}

export function sortSongs(songs, by = 'title') {
  const cmp = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
  const list = [...songs];
  if (by === 'artist') list.sort((a, b) => cmp(a.artist || '￿', b.artist || '￿') || cmp(a.title, b.title));
  else if (by === 'recent') list.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
  else if (by === 'opened') list.sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
  else list.sort((a, b) => cmp(a.title, b.title));
  return list;
}

/**
 * Finds songs matching every word of the query in the title, artist, album,
 * tags or lyrics. Title matches come first, then artist, album, tags, lyrics.
 * @returns {{song: object, where: 'all'|'title'|'artist'|'album'|'tags'|'lyrics', snippet: object|null}[]}
 */
export function searchSongs(songs, query, { tag = null, album = null, sort = 'title', view = 'all' } = {}) {
  const tagNorm = tag ? normalize(tag) : null;
  let pool = view === 'recent' ? recentSongs(songs) : view === 'favorites' ? songs.filter((s) => s.favorite) : songs;
  if (view === 'recent') sort = 'opened';
  if (tagNorm) pool = pool.filter((s) => (s.tags || []).some((t) => normalize(t) === tagNorm));
  if (album) pool = pool.filter((s) => albumKey(s.album) === albumKey(album));
  const q = normalize(query).trim();
  if (!q) return sortSongs(pool, sort).map((song) => ({ song, where: 'all', snippet: null }));

  const words = q.split(' ').filter(Boolean);
  const results = [];
  for (const song of pool) {
    const ix = songIndex(song);
    const head = ix.title + ' ' + ix.artist + ' ' + ix.album + ' ' + ix.tags;
    // The whole phrase in the lyrics, or every word somewhere.
    const phraseInLyrics = words.length > 1 && ix.lyricsNorm.includes(q);
    if (!phraseInLyrics && !words.every((w) => head.includes(w) || ix.lyricsNorm.includes(w))) continue;

    let where;
    let rank;
    if (ix.title.includes(q)) { where = 'title'; rank = ix.title.startsWith(q) ? 0 : 1; }
    else if (words.every((w) => ix.title.includes(w))) { where = 'title'; rank = 2; }
    else if (ix.artist.includes(q) || words.every((w) => (ix.title + ' ' + ix.artist).includes(w))) { where = 'artist'; rank = 3; }
    else if (ix.album.includes(q) || words.every((w) => (ix.title + ' ' + ix.artist + ' ' + ix.album).includes(w))) { where = 'album'; rank = 4; }
    else if (words.every((w) => head.includes(w))) { where = 'tags'; rank = 5; }
    else { where = 'lyrics'; rank = phraseInLyrics ? 6 : 7; }

    let snip = null;
    if (where === 'lyrics') {
      const lyricWord = phraseInLyrics ? q : words.find((w) => !head.includes(w)) || words[0];
      snip = snippet(ix.lyrics, ix.lyricsNorm, lyricWord);
    }
    results.push({ song, where, snippet: snip, rank });
  }
  const order = new Map(sortSongs(results.map((r) => r.song), sort).map((s, i) => [s.id, i]));
  results.sort((a, b) => a.rank - b.rank || order.get(a.song.id) - order.get(b.song.id));
  return results.map(({ rank, ...r }) => r);
}

// ---------- Favorites and recently opened ----------

export const RECENT_LIMIT = 10;

/** The songs opened last, newest first. */
export function recentSongs(songs, limit = RECENT_LIMIT) {
  return songs
    .filter((s) => s.openedAt)
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, limit);
}

/** The songs added last, newest first. */
export function lastAddedSongs(songs, limit = RECENT_LIMIT) {
  return sortSongs(songs, 'recent').slice(0, limit);
}

// All tags in the library with how many songs carry each, A to Z.
export function allTags(songs) {
  const map = new Map();
  for (const s of songs) {
    for (const t of s.tags || []) {
      const key = normalize(t);
      const e = map.get(key);
      if (e) e.count++;
      else map.set(key, { tag: t, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
}

// ---------- Artists ----------

/** The same for every spelling of an artist: case, accents and extra spaces don't matter. */
export function artistKey(name) {
  return normalize(name).trim();
}

/**
 * All artists with their songs (A to Z), A to Z. The name shown is the most
 * used spelling. Songs without an artist come last, under the name ''.
 * @returns {{name: string, songs: object[]}[]}
 */
export function allArtists(songs) {
  const map = new Map();
  for (const s of sortSongs(songs)) {
    const key = artistKey(s.artist);
    let e = map.get(key);
    if (!e) map.set(key, (e = { spellings: new Map(), songs: [] }));
    const name = String(s.artist || '').trim().replace(/\s+/g, ' ');
    e.spellings.set(name, (e.spellings.get(name) || 0) + 1);
    e.songs.push(s);
  }
  return [...map.values()]
    .map((e) => ({ name: [...e.spellings].sort((a, b) => b[1] - a[1])[0][0], songs: e.songs }))
    .sort((a, b) => !a.name - !b.name || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

// ---------- Albums ----------

/** The same for every spelling of an album, like artistKey. */
export function albumKey(name) {
  return normalize(name).trim();
}

/** All album names with how many songs each has, A to Z, in their most used spelling. */
export function allAlbums(songs) {
  const map = new Map();
  for (const s of songs) {
    const key = albumKey(s.album);
    if (!key) continue;
    if (!map.has(key)) map.set(key, new Map());
    const spellings = map.get(key);
    const name = s.album.trim().replace(/\s+/g, ' ');
    spellings.set(name, (spellings.get(name) || 0) + 1);
  }
  return [...map.values()]
    .map((e) => ({
      name: [...e].sort((a, b) => b[1] - a[1])[0][0],
      count: [...e.values()].reduce((a, b) => a + b, 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

// ---------- Editing tags ----------

export function addTag(song, tag) {
  const t = String(tag || '').trim().replace(/^#/, '').replace(/\s+/g, ' ');
  const tags = song.tags || [];
  if (!t || tags.some((x) => normalize(x) === normalize(t))) return song;
  return { ...song, tags: [...tags, t] };
}

export function removeTag(song, tag) {
  return { ...song, tags: (song.tags || []).filter((x) => normalize(x) !== normalize(tag)) };
}

// ---------- Export / import ----------

const SONG_FIELDS = [
  'id', 'title', 'artist', 'album', 'text', 'tags', 'fileName', 'importedAt', 'updatedAt', 'transpose', 'scrollSpeed',
  'favorite', 'openedAt',
];
const FILE_FIELDS = ['id', 'songId', 'name', 'type', 'kind', 'size', 'addedAt', 'data'];
const SET_FIELDS = ['id', 'name', 'songIds', 'createdAt', 'updatedAt'];

function pick(obj, fields) {
  const o = {};
  for (const k of fields) if (obj[k] !== undefined) o[k] = obj[k];
  return o;
}

/**
 * The whole library as one JSON-ready object.
 * @param files attachments with their content as base64 in `data`
 */
export function buildExport(songs, { files = [], setlists = [] } = {}, now = Date.now()) {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    count: songs.length,
    songs: songs.map((s) => pick(s, SONG_FIELDS)),
    setlists: setlists.map((s) => pick(s, SET_FIELDS)),
    files: files.map((f) => pick(f, FILE_FIELDS)),
  };
}

// ---------- Attachments ----------

const GP_EXT = /\.(gp|gp3|gp4|gp5|gpx|gp7|musicxml|mxl)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

/** What kind of attachment a file is: 'gp', 'pdf', 'image', or null if not supported. */
export function fileKind(name, type = '') {
  if (GP_EXT.test(name)) return 'gp';
  if (/\.pdf$/i.test(name) || type === 'application/pdf') return 'pdf';
  if (IMAGE_EXT.test(name) || /^image\//.test(type)) return 'image';
  return null;
}

/** A song title from a file name: "Artist - Song Title.gp5" -> {title, artist}. */
export function titleFromFileName(name) {
  const base = String(name || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(base);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base || 'Untitled' };
}

export function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

// ---------- Setlists ----------

/** Moves the item at index `from` by `by` places (−1 up, +1 down). */
export function moveItem(list, from, by) {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

export function exportFileName(now = new Date()) {
  const d = now.toISOString().slice(0, 10);
  return `songbook-library-${d}.json`;
}

/** Reads a backup file. Throws an Error with a readable message if it isn't one. */
export function parseExport(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    throw new Error('This file is not a SongBook backup.');
  }
  if (!data || data.format !== EXPORT_FORMAT || !Array.isArray(data.songs)) {
    throw new Error('This file is not a SongBook backup.');
  }
  if (data.version > EXPORT_VERSION) {
    throw new Error('This backup was made by a newer version of SongBook. Update the app and try again.');
  }
  const songs = [];
  for (const s of data.songs) {
    if (!s || typeof s.text !== 'string' || typeof s.id !== 'string' || !s.id) continue;
    // Backups from before albums may still name one in the song's header.
    const album = typeof s.album === 'string' ? s.album : songInfo(s.text).album;
    songs.push({
      id: s.id,
      title: typeof s.title === 'string' && s.title ? s.title : 'Untitled',
      artist: typeof s.artist === 'string' ? s.artist : '',
      ...(album ? { album } : {}),
      text: s.text,
      tags: Array.isArray(s.tags) ? s.tags.filter((t) => typeof t === 'string' && t.trim()) : [],
      fileName: typeof s.fileName === 'string' ? s.fileName : '',
      importedAt: Number(s.importedAt) || Date.now(),
      ...(Number(s.updatedAt) ? { updatedAt: Number(s.updatedAt) } : {}),
      ...(Number.isInteger(s.transpose) && s.transpose ? { transpose: s.transpose } : {}),
      ...(Number(s.scrollSpeed) ? { scrollSpeed: Number(s.scrollSpeed) } : {}),
      ...(s.favorite === true ? { favorite: true } : {}),
      ...(Number(s.openedAt) ? { openedAt: Number(s.openedAt) } : {}),
    });
  }
  const setlists = [];
  for (const x of Array.isArray(data.setlists) ? data.setlists : []) {
    if (!x || typeof x.id !== 'string' || !x.id || !Array.isArray(x.songIds)) continue;
    setlists.push({
      id: x.id,
      name: typeof x.name === 'string' && x.name.trim() ? x.name : 'Setlist',
      songIds: x.songIds.filter((v) => typeof v === 'string'),
      createdAt: Number(x.createdAt) || Date.now(),
      updatedAt: Number(x.updatedAt) || Number(x.createdAt) || Date.now(),
    });
  }
  const files = [];
  for (const f of Array.isArray(data.files) ? data.files : []) {
    if (!f || typeof f.id !== 'string' || typeof f.songId !== 'string' || typeof f.data !== 'string') continue;
    const name = typeof f.name === 'string' && f.name ? f.name : 'Attachment';
    const kind = fileKind(name, f.type) || (['gp', 'pdf', 'image'].includes(f.kind) ? f.kind : null);
    if (!kind) continue;
    files.push({
      id: f.id,
      songId: f.songId,
      name,
      type: typeof f.type === 'string' ? f.type : '',
      kind,
      size: Number(f.size) || 0,
      addedAt: Number(f.addedAt) || Date.now(),
      data: f.data,
    });
  }
  return { songs, setlists, files, exportedAt: data.exportedAt || null };
}

/**
 * Decides what a backup adds to the library. Nothing is deleted.
 * - A song not on the device is added.
 * - The same song (same id) is replaced only if the backup's copy is newer.
 * - A song whose text is already on the device under another id is skipped,
 *   and its attachments and setlist places go to the song already here.
 * - Attachments not on the device are added (same id, or same song + name + size, is skipped).
 * - Setlists: new ones are added, the same one (same id) is replaced if newer.
 * @returns {{toSave, added, updated, unchanged, filesToSave, setlistsToSave, filesAdded, setlistsAdded, setlistsUpdated}}
 */
export function planImport(existing, incoming, { files = [], setlists = [], existingFiles = [], existingSetlists = [] } = {}) {
  const plan = planSongs(existing, incoming);
  const mapId = (id) => plan.idMap.get(id) || id;

  const fileIds = new Set(existingFiles.map((f) => f.id));
  const fileSigs = new Set(existingFiles.map((f) => f.songId + '\u0000' + f.name + '\u0000' + f.size));
  const filesToSave = [];
  for (const f of files) {
    const g = { ...f, songId: mapId(f.songId) };
    const sig = g.songId + '\u0000' + g.name + '\u0000' + g.size;
    if (fileIds.has(g.id) || fileSigs.has(sig)) continue;
    fileIds.add(g.id);
    fileSigs.add(sig);
    filesToSave.push(g);
  }

  const setsById = new Map(existingSetlists.map((x) => [x.id, x]));
  const setlistsToSave = [];
  let setlistsAdded = 0;
  let setlistsUpdated = 0;
  for (const x of setlists) {
    const y = { ...x, songIds: [...new Set(x.songIds.map(mapId))] };
    const cur = setsById.get(y.id);
    if (!cur) { setlistsToSave.push(y); setlistsAdded++; continue; }
    const same = cur.name === y.name && JSON.stringify(cur.songIds) === JSON.stringify(y.songIds);
    if (!same && (y.updatedAt || 0) > (cur.updatedAt || 0)) { setlistsToSave.push(y); setlistsUpdated++; }
  }
  return { ...plan, filesToSave, filesAdded: filesToSave.length, setlistsToSave, setlistsAdded, setlistsUpdated };
}

// Favorites and "last opened" are added from a backup, never taken away.
function mergeMarks(target, other) {
  const favorite = !!(target.favorite || other.favorite);
  const openedAt = Math.max(target.openedAt || 0, other.openedAt || 0);
  const out = { ...target };
  if (favorite) out.favorite = true;
  if (openedAt) out.openedAt = openedAt;
  return out;
}

function marksDiffer(a, b) {
  return !!a.favorite !== !!b.favorite || (a.openedAt || 0) !== (b.openedAt || 0);
}

function planSongs(existing, incoming) {
  const byId = new Map(existing.map((s) => [s.id, s]));
  const existingIds = new Set(byId.keys());
  // Existing songs that only get a favorite mark or an opened time from the backup.
  const marked = new Map();
  const mark = (cur, s) => {
    const next = mergeMarks(marked.get(cur.id) || cur, s);
    if (marksDiffer(next, cur)) marked.set(cur.id, next);
  };
  // Text -> id of the song with that text, to spot the same song under another id.
  const texts = new Map(existing.filter((s) => s.text.trim()).map((s) => [s.text.trim(), s.id]));
  const idMap = new Map();
  const toSave = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const s of incoming) {
    const cur = byId.get(s.id);
    if (cur) {
      const curTime = cur.updatedAt || cur.importedAt || 0;
      const newTime = s.updatedAt || s.importedAt || 0;
      const same =
        cur.text === s.text && cur.title === s.title && cur.artist === s.artist &&
        (cur.album || '') === (s.album || '') &&
        JSON.stringify(cur.tags || []) === JSON.stringify(s.tags || []);
      if (!same && newTime > curTime) { toSave.push(mergeMarks(s, cur)); updated++; }
      else { unchanged++; mark(cur, s); }
      continue;
    }
    const key = s.text.trim();
    if (key && texts.has(key)) {
      const id = texts.get(key);
      idMap.set(s.id, id);
      unchanged++;
      if (existingIds.has(id)) mark(byId.get(id), s);
      continue;
    }
    if (key) texts.set(key, s.id);
    byId.set(s.id, s);
    toSave.push(s);
    added++;
  }
  const savedIds = new Set(toSave.map((s) => s.id));
  for (const [id, s] of marked) if (!savedIds.has(id)) toSave.push(s);
  return { toSave, added, updated, unchanged, idMap };
}
