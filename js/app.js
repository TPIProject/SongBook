import { parseSong, songInfo } from './parser.js';
import { applyTemplate } from './templates.js';
import { renderSong, renderChart, prettyChord } from './render.js';
import { hasChart } from './chart.js';
import {
  listSongs, getSong, putSong, putSongs, deleteSong, newId, takeInbox, askPersistent,
  listFiles, getFile, allFiles, fileCounts, putFile, putFiles, deleteFile,
  listSetlists, getSetlist, putSetlist, putSetlists, deleteSetlist,
} from './store.js';
import {
  searchSongs, allTags, addTag, removeTag, buildExport, exportFileName, parseExport, planImport,
  fileKind, titleFromFileName, formatSize, moveItem, recentSongs, allArtists, artistKey,
  lastAddedSongs, allAlbums, albumKey,
} from './library.js';
import { transposeSong, stepsLabel, clampSteps } from './music.js';
import { autoScroller, DEFAULT_SPEED } from './autoscroll.js';
import { keepScreenOn, wakeLockSupported } from './wakelock.js';
import { showEditor } from './editor.js';
import { chordView } from './chordui.js';
import { parseChord, guitarShapes, shapeMidi, QUALITIES } from './chords.js';
import { strumPanel } from './strumui.js';
import { addStrum, setStrum } from './edit.js';

const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const fileInput = $('#file-input');
const backupInput = $('#backup-input');
const attachInput = $('#attach-input');

const SAMPLES = ['samples/morning-road.txt', 'samples/waltz-in-bars.txt'];

// Viewer settings, remembered on this device.
const settings = Object.assign(
  { fontSize: 18, bars: true, layout: 'formatted', sort: 'title', listView: 'all', screenOn: false, chordInstrument: 'guitar', lastExportAt: 0, theme: 'auto', editor: {} },
  JSON.parse(localStorage.getItem('songbook.settings') || '{}')
);
function saveSettings() {
  localStorage.setItem('songbook.settings', JSON.stringify(settings));
}

// ---------- Theme: Auto (follows the phone), Light or Dark ----------

const THEMES = { auto: ['◐', 'Theme: Auto (follows the phone)'], light: ['☀', 'Theme: Light'], dark: ['☾', 'Theme: Dark'] };
const themeBtn = $('#theme');
const lightQuery = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = THEMES[settings.theme] ? settings.theme : 'auto';
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  themeBtn.textContent = THEMES[t][0];
  themeBtn.title = THEMES[t][1];
  themeBtn.setAttribute('aria-label', THEMES[t][1] + '. Tap to change.');
  const light = t === 'light' || (t === 'auto' && lightQuery.matches);
  document.querySelector('meta[name="theme-color"]').content = light ? '#fbfaf7' : '#1b1d22';
}
themeBtn.onclick = () => {
  const order = ['auto', 'light', 'dark'];
  settings.theme = order[(order.indexOf(settings.theme) + 1) % order.length];
  saveSettings();
  applyTheme();
  toast(THEMES[settings.theme][1]);
};
lightQuery.addEventListener('change', applyTheme);
applyTheme();

// Things the current screen must undo when you leave it (auto-scroll, viewers).
let cleanups = [];
function onLeave(fn) {
  cleanups.push(fn);
}
function leaveScreen() {
  for (const fn of cleanups.splice(0)) {
    try { fn(); } catch { /* ignore */ }
  }
}

// ---------- Small helpers ----------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(label, onclick, cls) {
  const b = el('button', cls, label);
  b.onclick = onclick;
  return b;
}

function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

function setHeader({ title, back }) {
  $('#title').textContent = title;
  $('#back').hidden = !back;
}

const KIND_LABEL = { gp: 'Guitar Pro', pdf: 'PDF', image: 'Picture' };
const KIND_ICON = { gp: '𝄞', pdf: '📄', image: '🖼' };

/**
 * A simple modal. build(box, close) fills it.
 * @returns {Promise<any>} what close() was called with
 */
function modal(title, build) {
  return new Promise((resolve) => {
    const d = el('dialog', 'modal');
    const head = el('div', 'modal-head');
    head.append(el('h3', null, title));
    const x = button('×', () => close(), 'icon');
    x.setAttribute('aria-label', 'Close');
    head.append(x);
    const box = el('div', 'modal-body');
    d.append(head, box);
    let done = false;
    function close(value) {
      if (done) return;
      done = true;
      d.close();
      d.remove();
      resolve(value);
    }
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    build(box, close);
    document.body.append(d);
    d.showModal();
  });
}

// ---------- Import ----------

// Reads a text file as UTF-8, falling back to Windows-1251 (common for
// Cyrillic song files) and then Windows-1252.
export async function readText(file) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    const cyr = new TextDecoder('windows-1251').decode(buf);
    // If most high bytes look like Cyrillic letters, keep that reading.
    const letters = (cyr.match(/[\u0400-\u04FF]/g) || []).length;
    const high = new Uint8Array(buf).filter((b) => b >= 0x80).length;
    if (high && letters / high > 0.6) return cyr;
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function fileRecord(file, songId) {
  const kind = fileKind(file.name, file.type);
  return {
    id: newId(),
    songId,
    name: file.name,
    type: file.type || (kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
    kind,
    size: file.size,
    addedAt: Date.now(),
    blob: file,
  };
}

// The song text of a PDF in a known layout, or ''.
async function readPdf(file) {
  toast('Reading PDF…');
  try {
    const { readPdfSong } = await import('./pdfsong.js');
    return (await readPdfSong(file)) || '';
  } catch (e) {
    console.warn('PDF not read as a song', e);
    return '';
  }
}

// Asks what to do with PDFs that were read into songs. They are already
// attached, so closing the question (or the app) keeps them.
async function askKeepPdfs(read) {
  const one = read.length === 1;
  const keep = await modal(one ? 'Keep the PDF?' : 'Keep the PDFs?', (box, close) => {
    const size = formatSize(read.reduce((sum, r) => sum + r.file.size, 0));
    box.append(
      el('p', null, one ? `“${read[0].song.title}” was read from the PDF and saved as a song.` : `${read.length} songs were read from PDFs and saved.`),
      el('p', 'muted', one
        ? `You can keep the PDF (${size}) attached to compare with, or keep only the song.`
        : `You can keep the PDFs (${size}) attached to compare with, or keep only the songs.`)
    );
    const foot = el('div', 'modal-foot');
    foot.append(
      button(one ? 'Keep PDF too' : 'Keep PDFs too', () => close(true)),
      button(one ? 'Only the song' : 'Only the songs', () => close(false), 'primary')
    );
    box.append(foot);
  });
  if (keep === false) for (const r of read) await deleteFile(r.file.id);
}

// Text files become songs. Guitar Pro files, PDFs and pictures become a song
// named after the file, with the file attached.
async function importFiles(files) {
  const added = [];
  const readPdfs = []; // PDFs that became songs with text
  for (const file of files) {
    const now = Date.now();
    if (fileKind(file.name, file.type)) {
      // A PDF in a known layout becomes a song with text; keeping it is optional.
      const text = fileKind(file.name, file.type) === 'pdf' ? await readPdf(file) : '';
      const info = text ? songInfo(text, file.name) : { ...titleFromFileName(file.name), tags: [] };
      const song = { id: newId(), ...info, text, fileName: file.name, importedAt: now };
      await putSong(song);
      const record = await putFile(fileRecord(file, song.id));
      if (text) readPdfs.push({ song, file: record });
      added.push(song);
      continue;
    }
    const text = applyTemplate(await readText(file));
    const info = songInfo(text, file.name);
    const song = { id: newId(), ...info, text, fileName: file.name, importedAt: now };
    await putSong(song);
    added.push(song);
  }
  if (added.length) askPersistent();
  if (readPdfs.length) await askKeepPdfs(readPdfs);
  return added;
}

async function importSamples() {
  const files = [];
  for (const url of SAMPLES) {
    const res = await fetch(url);
    const text = await res.text();
    files.push(new File([text], url.split('/').pop(), { type: 'text/plain' }));
  }
  await importFiles(files);
  route();
}

fileInput.addEventListener('change', async () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  if (!files.length) return;
  const added = await importFiles(files);
  if (added.length === 1) location.hash = '#/song/' + added[0].id;
  else route();
  toast(added.length === 1 ? 'Song added' : added.length + ' songs added');
});

// ---------- Library: songs and setlists ----------

// What the library screen shows; kept while you open a song and come back.
const listState = { q: '', tag: null, album: null, artistQ: '' };

// Where you were in a list (by its address) when you opened something from it.
const savedScroll = new Map();
function restoreScroll() {
  if (prevHash === lastHash) return; // the same screen drawn again, e.g. after an import
  const key = location.hash || '#/';
  window.scrollTo(0, savedScroll.get(key) || 0);
  savedScroll.delete(key);
}

function libraryTabs(active) {
  const nav = el('nav', 'tabs');
  const mk = (label, hash, key) => {
    const a = el('a', 'tab-link', label);
    a.href = hash;
    if (key === active) a.setAttribute('aria-current', 'page');
    return a;
  };
  nav.append(mk('Songs', '#/', 'songs'), mk('Artists', '#/artists', 'artists'), mk('Setlists', '#/sets', 'sets'), mk('Chords', '#/chords', 'chords'));
  return nav;
}

/** One song in a list: title, file badges, artist, album, tags and the favorite star. */
function songItem(s, fileCount, { snippet = null, showArtist = true, onFavorite } = {}) {
  const li = el('li');
  const a = el('a');
  a.href = '#/song/' + s.id;
  const titleRow = el('span', 'song-title');
  titleRow.append(s.title);
  if (fileCount) {
    for (const kind of ['gp', 'pdf', 'image']) {
      if (fileCount[kind]) titleRow.append(' ', el('span', 'file-badge ' + kind, kind === 'gp' ? 'GP' : kind === 'pdf' ? 'PDF' : 'IMG'));
    }
  }
  a.append(titleRow);
  const by = [showArtist && s.artist, s.album].filter(Boolean).join(' · ');
  if (by) a.append(el('span', 'song-artist', by));
  if (snippet) {
    const sn = el('span', 'snippet');
    sn.append(snippet.before, el('mark', null, snippet.match), snippet.after);
    a.append(sn);
  }
  if (s.tags?.length) {
    const tg = el('span', 'song-tags');
    for (const t of s.tags) tg.append(el('span', 'tag-small', t));
    a.append(tg);
  }
  li.append(a, favoriteButton(s, onFavorite));
  return li;
}

/** A titled row of song cards that scrolls sideways. */
function songRow(title, songs) {
  const box = el('section', 'song-row');
  const ul = el('ul');
  for (const s of songs) {
    const li = el('li');
    const a = el('a');
    a.href = '#/song/' + s.id;
    a.append(el('span', 'song-title', s.title));
    if (s.artist) a.append(el('span', 'song-artist', s.artist));
    li.append(a);
    ul.append(li);
  }
  box.append(el('h3', null, title), ul);
  return box;
}

async function showList() {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  const [songs, counts] = await Promise.all([listSongs(), fileCounts()]);
  view.replaceChildren();
  view.append(libraryTabs('songs'));

  const actions = el('div', 'list-actions');
  const importBtn = el('button', 'primary', 'Import files');
  importBtn.title = 'Text songs, Guitar Pro files, PDFs or pictures';
  importBtn.onclick = () => fileInput.click();
  actions.append(importBtn, button('New song', () => { location.hash = '#/new'; }));
  view.append(actions);

  if (!songs.length) {
    const empty = el('div', 'empty');
    empty.innerHTML =
      '<p>No songs yet.</p><p>Import plain text files with chords on their own line above the lyrics, ' +
      'or Guitar Pro files and PDFs. See the format guide in the README, or start with two example songs.</p>';
    const demo = el('button', null, 'Add example songs');
    demo.onclick = importSamples;
    const restore = el('button', null, 'Restore a backup');
    restore.onclick = () => backupInput.click();
    const btns = el('div', 'list-actions');
    btns.append(demo, restore);
    empty.append(btns);
    view.append(empty);
    return;
  }

  // All / Favorites / Recent
  if (!['all', 'favorites', 'recent'].includes(settings.listView)) settings.listView = 'all';
  const viewRow = el('div', 'view-switch');
  viewRow.setAttribute('role', 'group');
  viewRow.setAttribute('aria-label', 'Show');
  const drawViewRow = () => {
    viewRow.replaceChildren();
    for (const [v, label] of [['all', 'All'], ['favorites', '★ Favorites'], ['recent', 'Recent']]) {
      const b = el('button', null, label);
      b.setAttribute('aria-pressed', String(settings.listView === v));
      b.onclick = () => {
        settings.listView = v;
        saveSettings();
        drawViewRow();
        drawResults();
      };
      viewRow.append(b);
    }
  };
  drawViewRow();
  view.append(viewRow);

  // Search box
  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = 'Search title, artist, album or lyrics';
  search.setAttribute('aria-label', 'Search songs');
  search.autocomplete = 'off';
  search.value = listState.q;
  const searchWrap = el('div', 'search-wrap');
  searchWrap.append(search);
  view.append(searchWrap);

  // Tag filter
  const tags = allTags(songs);
  if (listState.tag && !tags.some((t) => t.tag.toLowerCase() === listState.tag.toLowerCase())) listState.tag = null;
  const tagRow = el('div', 'tag-filter');
  const drawTagRow = () => {
    tagRow.replaceChildren();
    const mk = (label, value) => {
      const b = el('button', 'tag-chip', label);
      const on = value === null ? !listState.tag : listState.tag?.toLowerCase() === value.toLowerCase();
      b.setAttribute('aria-pressed', String(on));
      b.onclick = () => { listState.tag = value; drawTagRow(); drawResults(); };
      return b;
    };
    tagRow.append(mk('All', null));
    for (const t of tags) tagRow.append(mk(t.tag + ' ' + t.count, t.tag));
  };
  if (tags.length) { drawTagRow(); view.append(tagRow); }

  // Last used and last added; hidden while searching or filtering
  const rows = el('div');
  const used = recentSongs(songs);
  if (used.length) rows.append(songRow('Last used', used));
  rows.append(songRow('Last added', lastAddedSongs(songs)));
  view.append(rows);

  // Album filter
  const albums = allAlbums(songs);
  const album = listState.album && albums.find((a) => albumKey(a.name) === albumKey(listState.album));
  listState.album = album ? album.name : null;
  const albumSel = el('select', 'sort');
  albumSel.setAttribute('aria-label', 'Album');
  albumSel.append(new Option('All albums', ''));
  for (const a of albums) albumSel.append(new Option(a.name + ' (' + a.count + ')', a.name));
  albumSel.value = listState.album || '';
  albumSel.onchange = () => { listState.album = albumSel.value || null; drawResults(); };

  // Count, album and sort
  const bar = el('div', 'list-bar');
  const count = el('span', 'count');
  const sortSel = el('select', 'sort');
  sortSel.setAttribute('aria-label', 'Sort by');
  for (const [v, label] of [['title', 'Title A–Z'], ['artist', 'Artist A–Z'], ['recent', 'Recently added']]) {
    const o = el('option', null, label);
    o.value = v;
    sortSel.append(o);
  }
  sortSel.value = settings.sort;
  sortSel.onchange = () => { settings.sort = sortSel.value; saveSettings(); drawResults(); };
  const selects = el('div', 'list-selects');
  if (albums.length) selects.append(albumSel);
  selects.append(sortSel);
  bar.append(count, selects);
  view.append(bar);

  const ul = el('ul', 'song-list');
  view.append(ul);

  const drawResults = () => {
    const lv = settings.listView;
    const results = searchSongs(songs, listState.q, { tag: listState.tag, album: listState.album, sort: settings.sort, view: lv });
    const filtered = listState.q.trim() || listState.tag || listState.album;
    rows.hidden = !!filtered || lv !== 'all';
    const total = lv === 'favorites' ? songs.filter((s) => s.favorite).length
      : lv === 'recent' ? recentSongs(songs).length : songs.length;
    const noun = lv === 'favorites' ? ['favorite', 'favorites'] : lv === 'recent' ? ['recent song', 'recent songs'] : ['song', 'songs'];
    count.textContent = filtered
      ? plural(results.length, 'match', 'matches') + ' of ' + total
      : plural(total, ...noun);
    sortSel.hidden = lv === 'recent';
    ul.replaceChildren();
    if (!results.length) {
      const msg = filtered ? 'No songs match.'
        : lv === 'favorites' ? 'No favorites yet. Tap the ☆ next to a song to add it here.'
        : lv === 'recent' ? 'Songs you open will show up here.' : 'No songs match.';
      ul.append(el('li', 'no-results', msg));
      return;
    }
    for (const { song: s, snippet } of results) {
      ul.append(songItem(s, counts.get(s.id), {
        snippet,
        onFavorite: () => { if (settings.listView === 'favorites') drawResults(); },
      }));
    }
  };
  search.oninput = () => { listState.q = search.value; drawResults(); };
  drawResults();

  view.append(backupPanel(songs));

  restoreScroll();
}

// ---------- Artists ----------

const NO_ARTIST = 'No artist';
const artistHash = (name) => (name ? '#/artist/' + encodeURIComponent(name) : '#/no-artist');

async function showArtists() {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  const artists = allArtists(await listSongs());
  view.replaceChildren(libraryTabs('artists'));
  if (!artists.length) {
    view.append(el('p', 'empty', 'No artists yet. Add songs in the Songs tab and their artists will show up here.'));
    return;
  }

  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = 'Search artists';
  search.setAttribute('aria-label', 'Search artists');
  search.autocomplete = 'off';
  search.value = listState.artistQ;
  const searchWrap = el('div', 'search-wrap');
  searchWrap.append(search);
  const count = el('span', 'count');
  const bar = el('div', 'list-bar');
  bar.append(count);
  const ul = el('ul', 'song-list');
  view.append(searchWrap, bar, ul);

  const total = artists.filter((a) => a.name).length;
  const draw = () => {
    const q = artistKey(listState.artistQ);
    const found = q ? artists.filter((a) => a.name && artistKey(a.name).includes(q)) : artists;
    count.textContent = q
      ? plural(found.length, 'match', 'matches') + ' of ' + total
      : plural(total, 'artist', 'artists');
    ul.replaceChildren();
    if (!found.length) ul.append(el('li', 'no-results', 'No artists match.'));
    for (const { name, songs } of found) {
      const li = el('li');
      const a = el('a');
      a.href = artistHash(name);
      a.append(
        el('span', 'song-title' + (name ? '' : ' muted'), name || NO_ARTIST),
        el('span', 'song-artist', plural(songs.length, 'song', 'songs'))
      );
      li.append(a);
      ul.append(li);
    }
  };
  search.oninput = () => { listState.artistQ = search.value; draw(); };
  draw();
  restoreScroll();
}

/** All songs of one artist; '' shows the songs without an artist. */
async function showArtist(name) {
  const [songs, counts] = await Promise.all([listSongs(), fileCounts()]);
  const key = artistKey(name);
  const artist = allArtists(songs).find((a) => artistKey(a.name) === key);
  // The last song was deleted or moved to another artist.
  if (!artist) { location.replace('#/artists'); return; }
  document.body.dataset.screen = 'artist';
  const title = artist.name || NO_ARTIST;
  setHeader({ title, back: true });
  const head = el('div', 'song-head');
  head.append(el('h2', null, title), el('div', 'artist', plural(artist.songs.length, 'song', 'songs')));
  const ul = el('ul', 'song-list');
  for (const s of artist.songs) ul.append(songItem(s, counts.get(s.id), { showArtist: false }));
  view.replaceChildren(head, ul);
  if (!artist.name) view.append(el('p', 'muted', 'To add an artist, open a song and tap Edit.'));
  restoreScroll();
}

async function showSetlists() {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  const [sets, songs] = await Promise.all([listSetlists(), listSongs()]);
  const have = new Set(songs.map((s) => s.id));
  view.replaceChildren(libraryTabs('sets'));

  const actions = el('div', 'list-actions');
  actions.append(button('New setlist', async () => {
    const set = await newSetlist();
    if (set) location.hash = '#/set/' + set.id;
  }, 'primary'));
  view.append(actions);

  if (!sets.length) {
    view.append(el('p', 'empty', 'No setlists yet. A setlist is an ordered list of songs for a gig or a practice. ' +
      'Open it and move from song to song with the arrows at the top.'));
    return;
  }
  const ul = el('ul', 'song-list');
  for (const set of sets) {
    const li = el('li');
    const a = el('a');
    a.href = '#/set/' + set.id;
    a.append(el('span', 'song-title', set.name));
    a.append(el('span', 'song-artist', plural(set.songIds.filter((id) => have.has(id)).length, 'song', 'songs')));
    li.append(a);
    ul.append(li);
  }
  view.append(ul);
}

async function newSetlist(firstSongId) {
  const name = (prompt('Name of the new setlist', 'Setlist ' + new Date().toLocaleDateString()) || '').trim();
  if (!name) return null;
  const now = Date.now();
  const set = { id: newId(), name, songIds: firstSongId ? [firstSongId] : [], createdAt: now, updatedAt: now };
  await putSetlist(set);
  return set;
}

async function showSetlist(id) {
  const set = await getSetlist(id);
  if (!set) { location.hash = '#/sets'; return; }
  document.body.dataset.screen = 'setlist';
  setHeader({ title: set.name, back: true });
  const songs = await listSongs();
  const byId = new Map(songs.map((s) => [s.id, s]));
  set.songIds = set.songIds.filter((x) => byId.has(x));

  const save = async () => {
    set.updatedAt = Date.now();
    await putSetlist(set);
    draw();
  };

  view.replaceChildren();
  const head = el('div', 'song-head');
  const h = el('h2', null, set.name);
  const sub = el('div', 'artist');
  head.append(h, sub);
  const tools = el('div', 'tools');
  const start = button('▶ Start', () => { location.hash = '#/set/' + set.id + '/0'; }, 'primary');
  tools.append(
    start,
    button('Add songs', async () => {
      const picked = await pickSongs(songs, set.songIds);
      if (!picked) return;
      // Keep the order of songs already in the list; new ones go to the end.
      const keep = set.songIds.filter((x) => picked.has(x));
      const added = [...picked].filter((x) => !keep.includes(x));
      set.songIds = [...keep, ...added];
      await save();
    }),
    button('Rename', async () => {
      const name = (prompt('Setlist name', set.name) || '').trim();
      if (!name || name === set.name) return;
      set.name = name;
      setHeader({ title: name, back: true });
      h.textContent = name;
      await save();
    }),
    el('span', 'spacer'),
    button('Delete', async () => {
      if (!confirm(`Delete the setlist "${set.name}"? The songs stay in the library.`)) return;
      await deleteSetlist(set.id);
      location.hash = '#/sets';
      toast('Setlist deleted');
    }, 'danger')
  );
  const ol = el('ol', 'set-list');
  view.append(head, tools, ol);

  function draw() {
    sub.textContent = plural(set.songIds.length, 'song', 'songs');
    start.disabled = !set.songIds.length;
    ol.replaceChildren();
    if (!set.songIds.length) {
      ol.append(el('li', 'no-results', 'No songs yet. Tap "Add songs".'));
      return;
    }
    set.songIds.forEach((sid, i) => {
      const s = byId.get(sid);
      const li = el('li');
      const a = el('a', 'set-song');
      a.href = '#/set/' + set.id + '/' + i;
      a.append(el('span', 'set-num', String(i + 1)));
      const t = el('span', 'set-text');
      t.append(el('span', 'song-title', s.title));
      if (s.artist) t.append(el('span', 'song-artist', s.artist));
      a.append(t);
      const up = button('↑', () => { set.songIds = moveItem(set.songIds, i, -1); save(); }, 'icon-btn');
      up.setAttribute('aria-label', 'Move up');
      up.disabled = i === 0;
      const down = button('↓', () => { set.songIds = moveItem(set.songIds, i, 1); save(); }, 'icon-btn');
      down.setAttribute('aria-label', 'Move down');
      down.disabled = i === set.songIds.length - 1;
      const rm = button('×', () => { set.songIds = set.songIds.filter((_, j) => j !== i); save(); }, 'icon-btn');
      rm.setAttribute('aria-label', 'Remove from setlist');
      li.append(a, up, down, rm);
      ol.append(li);
    });
  }
  draw();
}

/** Lets you tick songs. Resolves to a Set of song ids, or undefined if closed. */
function pickSongs(songs, selected) {
  const chosen = new Set(selected);
  return modal('Add songs', (box, close) => {
    const search = el('input', 'search');
    search.type = 'search';
    search.placeholder = 'Search';
    search.setAttribute('aria-label', 'Search songs');
    const ul = el('ul', 'pick-list');
    const draw = () => {
      ul.replaceChildren();
      for (const { song: s } of searchSongs(songs, search.value, { sort: 'title' })) {
        const li = el('li');
        const label = el('label', 'pick');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = chosen.has(s.id);
        cb.onchange = () => { if (cb.checked) chosen.add(s.id); else chosen.delete(s.id); };
        const t = el('span', 'set-text');
        t.append(el('span', 'song-title', s.title));
        if (s.artist) t.append(el('span', 'song-artist', s.artist));
        label.append(cb, t);
        li.append(label);
        ul.append(li);
      }
    };
    search.oninput = draw;
    draw();
    const done = button('Done', () => close(chosen), 'primary');
    const foot = el('div', 'modal-foot');
    foot.append(done);
    box.append(search, ul, foot);
  });
}

/** Ticks which setlists a song is in. */
async function chooseSetlists(song) {
  const sets = await listSetlists();
  await modal('Setlists', (box, close) => {
    const ul = el('ul', 'pick-list');
    for (const set of sets) {
      const li = el('li');
      const label = el('label', 'pick');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = set.songIds.includes(song.id);
      cb.onchange = async () => {
        set.songIds = cb.checked ? [...set.songIds, song.id] : set.songIds.filter((x) => x !== song.id);
        set.updatedAt = Date.now();
        await putSetlist(set);
      };
      label.append(cb, el('span', 'song-title', set.name));
      li.append(label);
      ul.append(li);
    }
    if (!sets.length) ul.append(el('li', 'muted', 'No setlists yet.'));
    const foot = el('div', 'modal-foot');
    foot.append(
      button('New setlist with this song', async () => {
        const set = await newSetlist(song.id);
        if (set) { toast('Added to ' + set.name); close(); }
      }),
      button('Done', () => close(), 'primary')
    );
    box.append(ul, foot);
  });
}

// ---------- Export / import of the whole library ----------

function backupPanel(songs) {
  const box = el('section', 'backup');
  box.append(el('h3', null, 'Backup'));
  const note = el('p', 'muted');
  const last = settings.lastExportAt
    ? 'Last export: ' + new Date(settings.lastExportAt).toLocaleDateString()
    : 'Not exported yet';
  note.textContent =
    'Songs, attachments and setlists are stored on this device only. Export the library to keep a copy or to ' +
    'move it to another device. ' + last + '.';
  const btns = el('div', 'list-actions');
  const exp = el('button', null, 'Export library');
  exp.onclick = async () => {
    exp.disabled = true;
    try { await exportLibrary(songs); } finally { exp.disabled = false; }
  };
  const imp = el('button', null, 'Import backup');
  imp.onclick = () => backupInput.click();
  btns.append(exp, imp);
  box.append(note, btns);
  return box;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || 'application/octet-stream' });
}

async function exportLibrary(songs) {
  const [stored, setlists] = await Promise.all([allFiles(), listSetlists()]);
  const files = [];
  for (const f of stored) {
    const { blob, ...rest } = f;
    files.push({ ...rest, data: await blobToBase64(blob) });
  }
  const data = JSON.stringify(buildExport(songs, { files, setlists }), null, 1);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  settings.lastExportAt = Date.now();
  saveSettings();
  const parts = [plural(songs.length, 'song', 'songs')];
  if (files.length) parts.push(plural(files.length, 'attachment', 'attachments'));
  if (setlists.length) parts.push(plural(setlists.length, 'setlist', 'setlists'));
  toast(parts.join(', ') + ' exported (' + formatSize(blob.size) + ')');
  if (document.body.dataset.screen === 'list') route();
}

async function importBackup(file) {
  let backup;
  try {
    backup = parseExport(await file.text());
  } catch (e) {
    toast(e.message);
    return;
  }
  const [songs, existingFiles, existingSetlists] = await Promise.all([listSongs(), allFiles(), listSetlists()]);
  const plan = planImport(songs, backup.songs, {
    files: backup.files, setlists: backup.setlists, existingFiles, existingSetlists,
  });
  if (plan.toSave.length) await putSongs(plan.toSave);
  if (plan.filesToSave.length) {
    await putFiles(plan.filesToSave.map(({ data, ...f }) => ({ ...f, blob: base64ToBlob(data, f.type) })));
  }
  if (plan.setlistsToSave.length) await putSetlists(plan.setlistsToSave);
  askPersistent();
  const parts = [];
  if (plan.added) parts.push(plural(plan.added, 'song', 'songs') + ' added');
  if (plan.updated) parts.push(plan.updated + ' updated');
  if (plan.unchanged) parts.push(plan.unchanged + ' already here');
  if (plan.filesAdded) parts.push(plural(plan.filesAdded, 'attachment', 'attachments'));
  if (plan.setlistsAdded + plan.setlistsUpdated) parts.push(plural(plan.setlistsAdded + plan.setlistsUpdated, 'setlist', 'setlists'));
  toast(parts.join(', ') || 'The backup is empty');
  if (location.hash === '#/' || location.hash === '') route();
  else location.hash = '#/';
}

backupInput.addEventListener('change', async () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (file) await importBackup(file);
});

// ---------- Song page ----------

function metaChips(meta, { transpose = 0, originalKey } = {}) {
  const wrap = el('div', 'meta');
  const fields = [
    ['key', 'Key'], ['time', 'Time'], ['tempo', 'Tempo'], ['capo', 'Capo'], ['tuning', 'Tuning'],
  ];
  for (const [k, label] of fields) {
    if (!meta[k]) continue;
    const chip = el('span', 'chip');
    chip.append(el('b', null, label), ' ');
    let value = meta[k] + (k === 'tempo' && /^\d+$/.test(meta[k]) ? ' bpm' : '');
    if (k === 'key' && transpose && originalKey) value += ' (orig. ' + originalKey + ')';
    chip.append(el('span', null, value));
    wrap.append(chip);
  }
  return wrap;
}

function toggle(label, on, onChange) {
  const b = el('button', 'toggle', label);
  b.setAttribute('aria-pressed', String(on));
  b.onclick = () => {
    const v = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(v));
    onChange(v);
  };
  return b;
}

// Tags under the song title: tap × to remove, "+ Tag" to add.
function tagEditor(song) {
  const wrap = el('div', 'song-tags-edit');
  const save = async (next) => {
    next.updatedAt = Date.now();
    await putSong(next);
    Object.assign(song, next);
    draw();
  };
  const draw = () => {
    wrap.replaceChildren();
    for (const t of song.tags || []) {
      const chip = el('span', 'tag-chip static');
      chip.append(el('span', null, t));
      const x = el('button', 'tag-x', '×');
      x.setAttribute('aria-label', 'Remove tag ' + t);
      x.onclick = () => save(removeTag(song, t));
      chip.append(x);
      wrap.append(chip);
    }
    const add = el('button', 'tag-add', '+ Tag');
    add.onclick = async () => {
      const input = el('input', 'tag-input');
      input.placeholder = 'New tag';
      input.setAttribute('list', 'tag-options');
      const dl = el('datalist');
      dl.id = 'tag-options';
      for (const t of allTags(await listSongs())) {
        const o = el('option');
        o.value = t.tag;
        dl.append(o);
      }
      let done = false;
      const commit = async () => {
        if (done) return;
        done = true;
        const v = input.value.trim();
        if (v) await save(addTag(song, v));
        else draw();
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { done = true; draw(); }
      };
      input.onblur = commit;
      add.replaceWith(input, dl);
      input.focus();
    };
    const sets = el('button', 'tag-add', '+ Setlist');
    sets.onclick = () => chooseSetlists(song);
    wrap.append(add, sets);
  };
  draw();
  return wrap;
}

// Attached files under the song title.
let attachTarget = null;
attachInput.addEventListener('change', async () => {
  const files = [...attachInput.files];
  attachInput.value = '';
  const target = attachTarget;
  if (!files.length || !target) return;
  let n = 0;
  for (const f of files) {
    if (!fileKind(f.name, f.type)) { toast(f.name + ': only Guitar Pro, PDF or picture files'); continue; }
    await putFile(fileRecord(f, target.songId));
    n++;
  }
  if (n) { askPersistent(); toast(plural(n, 'file', 'files') + ' attached'); target.refresh(); }
});

function attachmentsBox(song, files, openHash) {
  const box = el('div', 'attachments');
  for (const f of files) {
    const a = el('a', 'attachment ' + f.kind);
    a.href = openHash(f);
    a.append(el('span', 'att-icon', KIND_ICON[f.kind] || '📎'));
    const t = el('span', 'att-text');
    t.append(el('span', 'att-name', f.name), el('span', 'att-meta', KIND_LABEL[f.kind] + ' · ' + formatSize(f.size)));
    a.append(t);
    box.append(a);
  }
  const add = el('button', 'tag-add', '+ Attach file');
  add.title = 'Guitar Pro, PDF or picture';
  add.onclick = () => {
    attachTarget = { songId: song.id, refresh: () => route() };
    attachInput.click();
  };
  box.append(add);
  return box;
}

/** The bar on top of a song opened from a setlist: previous, position, next. */
function setlistBar(set, index, songsById) {
  const bar = el('div', 'set-bar');
  const go = (i) => { location.hash = '#/set/' + set.id + '/' + i; };
  const prev = button('‹', () => go(index - 1), 'set-nav');
  prev.setAttribute('aria-label', 'Previous song');
  prev.disabled = index <= 0;
  const next = button('›', () => go(index + 1), 'set-nav');
  next.setAttribute('aria-label', 'Next song');
  next.disabled = index >= set.songIds.length - 1;
  const mid = el('a', 'set-pos');
  mid.href = '#/set/' + set.id;
  mid.append(el('b', null, index + 1 + ' / ' + set.songIds.length), ' ' + set.name);
  const nextSong = songsById.get(set.songIds[index + 1]);
  if (nextSong) mid.append(el('span', 'set-next', 'Next: ' + nextSong.title));
  bar.append(prev, mid, next);

  // Page-turner pedals and keyboards: arrow keys move through the setlist.
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.key === 'ArrowRight' && !next.disabled) go(index + 1);
    if (e.key === 'ArrowLeft' && !prev.disabled) go(index - 1);
  };
  document.addEventListener('keydown', onKey);
  onLeave(() => document.removeEventListener('keydown', onKey));
  return bar;
}

// Star that marks a song as a favorite. Not counted as an edit of the song.
function favoriteButton(song, onChange) {
  const b = el('button', 'fav');
  const draw = () => {
    b.textContent = song.favorite ? '★' : '☆';
    b.setAttribute('aria-pressed', String(!!song.favorite));
    b.setAttribute('aria-label', song.favorite ? 'Remove from favorites' : 'Add to favorites');
    b.title = b.getAttribute('aria-label');
  };
  b.onclick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (song.favorite) delete song.favorite;
    else song.favorite = true;
    draw();
    const cur = await getSong(song.id);
    if (cur) {
      if (song.favorite) cur.favorite = true;
      else delete cur.favorite;
      await putSong(cur);
    }
    onChange?.();
  };
  draw();
  return b;
}

async function showSong(id, setCtx = null) {
  const song = await getSong(id);
  if (!song) { location.hash = setCtx ? '#/set/' + setCtx.set.id : '#/'; return; }
  document.body.dataset.screen = 'song';
  setHeader({ title: setCtx ? setCtx.set.name : song.title, back: true });
  const files = await listFiles(song.id);
  const original = parseSong(song.text);
  // A song that is only an attachment may still have strumming patterns.
  const hasText = original.items.length > 0 || (song.text.trim().length > 0 && !original.strums.length);
  view.replaceChildren();

  if (setCtx) view.append(setlistBar(setCtx.set, setCtx.index, setCtx.songsById));

  // Remembered for the Recent list.
  song.openedAt = Date.now();
  putSong(song);

  const head = el('div', 'song-head');
  const h2 = el('h2', null, song.title);
  h2.append(' ', favoriteButton(song));
  head.append(h2);
  if (artistKey(song.artist)) {
    const by = el('div', 'artist');
    const link = el('a', null, song.artist);
    link.href = artistHash(song.artist);
    link.title = 'All songs by ' + song.artist;
    by.append(link);
    head.append(by);
  }
  if (albumKey(song.album)) {
    const on = el('div', 'artist');
    const link = el('a', null, song.album);
    link.href = '#/';
    link.title = 'All songs from ' + song.album;
    // Opens the song list filtered by this album.
    link.onclick = () => {
      Object.assign(listState, { q: '', tag: null, album: song.album });
      settings.listView = 'all';
      saveSettings();
      savedScroll.clear();
    };
    on.append('Album: ', link);
    head.append(on);
  }
  const chips = el('div');
  head.append(chips);
  head.append(tagEditor(song));
  const fileHash = (f) => '#/file/' + f.id;
  head.append(attachmentsBox(song, files, fileHash));
  view.append(head);

  const saveQuiet = (patch) => {
    // View preferences only: not counted as an edit of the song.
    Object.assign(song, patch);
    return putSong(song);
  };

  const tools = el('div', 'tools');
  const body = el('div');

  // Text size
  const applySize = () => view.style.setProperty('--song-size', settings.fontSize + 'px');
  const smaller = button('A−', () => { settings.fontSize = Math.max(12, settings.fontSize - 2); applySize(); saveSettings(); });
  smaller.setAttribute('aria-label', 'Smaller text');
  const bigger = button('A+', () => { settings.fontSize = Math.min(40, settings.fontSize + 2); applySize(); saveSettings(); });
  bigger.setAttribute('aria-label', 'Larger text');
  applySize();
  const sizeGroup = el('span', 'group');
  sizeGroup.append(smaller, bigger);
  if (hasText) tools.append(sizeGroup);

  // Transpose, remembered per song.
  let steps = clampSteps(song.transpose || 0);
  const stepLabel = el('button', 'step-label');
  stepLabel.title = 'Transpose. Tap to go back to the original key.';
  const chartable = hasText && hasChart(original);
  const chartOn = () => chartable && settings.layout === 'chart';
  let barsToggle = null; // of no use in the chart, which is always in bars
  const draw = () => {
    const parsed = transposeSong(original, steps);
    chips.replaceChildren(metaChips(parsed.meta, { transpose: steps, originalKey: original.meta.key }));
    stepLabel.textContent = 'Transpose ' + stepsLabel(steps);
    stepLabel.classList.toggle('active', steps !== 0);
    body.replaceChildren();
    if (!hasText) return;
    if (barsToggle) barsToggle.hidden = chartOn();
    if (settings.layout === 'text') {
      body.append(el('pre', 'raw', song.text));
    } else if (chartOn()) {
      body.append(renderChart(parsed));
    } else {
      body.append(renderSong(parsed, { bars: settings.bars }));
    }
  };
  const setSteps = (n) => {
    steps = clampSteps(n);
    if (Math.abs(steps) === 12) steps = 0;
    saveQuiet({ transpose: steps });
    draw();
  };
  if (hasText && original.hasChords) {
    const down = button('−', () => setSteps(steps - 1));
    down.setAttribute('aria-label', 'Transpose down a semitone');
    const up = button('+', () => setSteps(steps + 1));
    up.setAttribute('aria-label', 'Transpose up a semitone');
    stepLabel.onclick = () => setSteps(0);
    const tGroup = el('span', 'group');
    tGroup.append(down, stepLabel, up);
    tools.append(tGroup);
  }

  if (original.hasBars) {
    barsToggle = toggle('Bars', settings.bars, (v) => { settings.bars = v; saveSettings(); draw(); });
    tools.append(barsToggle);
  }
  if (hasText) {
    // Two ways to show the song instead of the usual one; at most one is on.
    const layouts = [...(chartable ? [['chart', 'Chords only']] : []), ['text', 'Original text']];
    const toggles = layouts.map(([layout, label]) => toggle(label, settings.layout === layout, (v) => {
      settings.layout = v ? layout : 'formatted';
      toggles.forEach((t, i) => t.setAttribute('aria-pressed', String(settings.layout === layouts[i][0])));
      saveSettings();
      draw();
    }));
    tools.append(...toggles);
  }

  // Keep the screen on while this song is open (auto-scroll does it anyway while running).
  if (wakeLockSupported()) {
    keepScreenOn('song', settings.screenOn);
    onLeave(() => keepScreenOn('song', false));
    const t = toggle('Screen on', settings.screenOn, (v) => {
      settings.screenOn = v;
      saveSettings();
      keepScreenOn('song', v);
      toast(v ? 'The screen stays on while a song is open' : 'The screen turns off as usual');
    });
    t.title = 'Keep the screen on while a song is open';
    tools.append(t);
  }

  tools.append(el('span', 'spacer'));
  tools.append(button('Edit', () => { location.hash = '#/edit/' + song.id; }));
  tools.append(button('Delete', async () => {
    const extra = files.length ? ' and its ' + plural(files.length, 'attachment', 'attachments') : '';
    if (!confirm(`Delete "${song.title}"${extra} from this device?`)) return;
    await deleteSong(song.id);
    location.hash = setCtx ? '#/set/' + setCtx.set.id : '#/';
    toast('Song deleted');
  }, 'danger'));

  // Strumming patterns are lines in the song text, so changing one is an edit.
  const strums = strumPanel({
    strums: original.strums,
    tempo: parseInt(original.meta.tempo, 10) || null,
    time: original.meta.time,
    sections: original.items.filter((it) => it.type === 'section').map((it) => it.label),
    // Played with the first chord on the page, as transposed.
    chordNotes: () => {
      const name = body.querySelector('.chord[data-chord]')?.dataset.chord;
      const shape = name && parseChord(name) && guitarShapes(parseChord(name))[0];
      return shape ? shapeMidi(shape.frets) : null;
    },
    modal,
    onChange: async (index, pattern) => {
      const text = index == null ? addStrum(song.text, pattern) : setStrum(song.text, index, pattern);
      Object.assign(song, { text, updatedAt: Date.now() });
      await putSong(song);
      if (settings.layout === 'text') draw();
      return parseSong(text).strums;
    },
  });
  onLeave(() => strums.stop());

  view.append(tools, strums.el, body);
  draw();

  // Tap a chord to see how to play it.
  body.addEventListener('click', (e) => {
    const c = e.target.closest('.chord[data-chord]');
    if (c && parseChord(c.dataset.chord)) chordPopup(c.dataset.chord);
  });

  if (!hasText && !files.length) body.append(el('p', 'muted', 'This song has no text.'));

  // Auto-scroll, with the speed remembered per song.
  if (hasText) {
    const scroller = autoScroller({
      speed: song.scrollSpeed || DEFAULT_SPEED,
      onSpeed: (n) => saveQuiet({ scrollSpeed: n }),
    });
    document.body.append(scroller.el);
    onLeave(() => scroller.destroy());
  }
  window.scrollTo(0, 0);
}

async function showSetSong(setId, index) {
  const set = await getSetlist(setId);
  if (!set) { location.hash = '#/sets'; return; }
  const songs = await listSongs();
  const songsById = new Map(songs.map((s) => [s.id, s]));
  set.songIds = set.songIds.filter((x) => songsById.has(x));
  if (!set.songIds.length) { location.hash = '#/set/' + set.id; return; }
  index = Math.max(0, Math.min(set.songIds.length - 1, index));
  await showSong(set.songIds[index], { set, index, songsById });
}

// ---------- Editor ----------

// Asked before leaving a screen with unsaved changes. Returns true to leave.
let leaveGuard = null;

async function showEdit(id) {
  const isNew = id == null;
  const song = isNew
    ? { id: newId(), title: '', artist: '', album: '', tags: [], text: '', fileName: '', importedAt: Date.now() }
    : await getSong(id);
  if (!song) { location.hash = '#/'; return; }
  document.body.dataset.screen = 'edit';
  setHeader({ title: isNew ? 'New song' : 'Edit: ' + song.title, back: true });
  const albums = allAlbums(await listSongs()).map((a) => a.name);
  const fromApp = !!prevHash;
  const close = () => {
    leaveGuard = null;
    if (isNew) location.hash = '#/';
    else if (fromApp) history.back();
    else location.replace('#/song/' + song.id);
  };
  const ed = showEditor(view, {
    song,
    albums,
    isNew,
    modal,
    toast,
    prefs: settings.editor,
    onSave: async (typed) => {
      saveSettings();
      const text = applyTemplate(typed); // a whole file may have been pasted in
      if (isNew && !text.trim()) { toast('Nothing to save yet'); return; }
      const info = songInfo(text, song.fileName || '');
      const tags = [...(song.tags || [])];
      for (const t of info.tags) if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
      const next = { ...song, title: info.title, artist: info.artist, album: info.album, tags, text, updatedAt: Date.now() };
      await putSong(next);
      if (isNew) askPersistent();
      leaveGuard = null;
      toast(isNew ? 'Song added' : 'Saved');
      if (isNew) location.replace('#/song/' + song.id);
      else close();
    },
  });
  leaveGuard = () => !ed.isDirty() || confirm('Leave without saving your changes?');
  const onUnload = (e) => { if (ed.isDirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);
  onLeave(() => { window.removeEventListener('beforeunload', onUnload); saveSettings(); });
  window.scrollTo(0, 0);
}

// ---------- Attachment viewer ----------

async function showFile(id) {
  const file = await getFile(id);
  if (!file) { location.hash = '#/'; return; }
  const song = await getSong(file.songId);
  document.body.dataset.screen = 'file';
  setHeader({ title: song ? song.title : file.name, back: true });
  view.replaceChildren();

  const head = el('div', 'file-head');
  head.append(el('div', 'att-name', file.name), el('div', 'att-meta', KIND_LABEL[file.kind] + ' · ' + formatSize(file.size)));
  const tools = el('div', 'tools');
  const extra = el('div', 'tools-row');
  const spacer = el('span', 'spacer');
  const save = button('Save copy', () => {
    const url = URL.createObjectURL(file.blob);
    const a = el('a');
    a.href = url;
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  const del = button('Remove', async () => {
    if (!confirm(`Remove "${file.name}" from this song?`)) return;
    await deleteFile(file.id);
    toast('Attachment removed');
    $('#back').click();
  }, 'danger');
  tools.append(extra, spacer, save, del);
  const box = el('div', 'file-view ' + file.kind);
  view.append(head, tools, box);
  window.scrollTo(0, 0);

  try {
    const viewers = await import('./viewers.js');
    const show = { gp: viewers.showGuitarPro, pdf: viewers.showPdf, image: viewers.showImage }[file.kind];
    const cleanup = await show(box, extra, file.blob);
    // Left the screen while it was loading.
    if (document.body.dataset.screen !== 'file' || !view.contains(box)) { cleanup(); return; }
    onLeave(cleanup);
  } catch (e) {
    console.error(e);
    box.replaceChildren(el('p', 'viewer-status', 'This file could not be opened here. You can still save a copy.'));
  }

  // PDFs and pictures (sheets, chord charts) can auto-scroll too.
  if (file.kind !== 'gp' && song) {
    const scroller = autoScroller({
      speed: song.scrollSpeed || DEFAULT_SPEED,
      onSpeed: (n) => { song.scrollSpeed = n; putSong(song); },
    });
    document.body.append(scroller.el);
    onLeave(() => scroller.destroy());
  }
}

// ---------- Chord finder ----------

const instrumentOpts = () => ({
  instrument: settings.chordInstrument,
  onInstrument: (v) => { settings.chordInstrument = v; saveSettings(); },
});

function chordPopup(name) {
  return modal('Chord', (box, close) => {
    box.append(chordView(name, instrumentOpts()));
    const foot = el('div', 'modal-foot');
    foot.append(button('Open in Chord finder', () => {
      close();
      location.hash = '#/chords/' + encodeURIComponent(name);
    }));
    box.append(foot);
  });
}

const COMMON_QUALITIES = 10;
const FINDER_ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

function showChords(name) {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  view.replaceChildren(libraryTabs('chords'));
  if (!name) name = settings.lastChord || 'C';
  let chord = parseChord(name);

  const finder = el('div', 'finder');
  const input = el('input', 'chord-search');
  input.type = 'search';
  input.placeholder = 'Type a chord, e.g. F#m7 or D/F#';
  input.autocapitalize = 'off';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = name;
  input.setAttribute('aria-label', 'Chord name');

  const roots = el('div', 'chip-row finder-roots');
  const quals = el('div', 'chip-row finder-quals');
  let showAll = false;
  const result = el('div');
  finder.append(input, roots, quals);
  view.append(finder, result);

  const go = (n) => {
    name = n;
    chord = parseChord(n);
    if (chord) { settings.lastChord = n; saveSettings(); }
    history.replaceState(null, '', '#/chords/' + encodeURIComponent(n));
    lastHash = location.hash;
    draw();
  };

  function draw() {
    const rootName = chord ? chord.root : null;
    const qid = chord ? chord.quality.id : null;
    roots.replaceChildren(...FINDER_ROOTS.map((r) => {
      const b = button(prettyChord(r), () => {
        const n = r + (chord ? chord.quality.id : '');
        input.value = n;
        go(n);
      }, 'pick-chip');
      b.setAttribute('aria-pressed', String(rootName != null && parseChord(r).rootPc === chord.rootPc));
      return b;
    }));
    const list = showAll ? QUALITIES : QUALITIES.slice(0, COMMON_QUALITIES);
    const qBtns = list.map((q) => {
      const b = button(q.label, () => {
        const n = (chord ? chord.root : 'C') + q.id;
        input.value = n;
        go(n);
      }, 'pick-chip');
      b.setAttribute('aria-pressed', String(q.id === qid && !(chord && chord.bass)));
      return b;
    });
    const more = button(showAll ? 'Fewer' : 'More…', () => { showAll = !showAll; draw(); }, 'pick-chip link-chip');
    // Keep the chosen kind visible even when it's not one of the common ones.
    if (!showAll && chord && QUALITIES.indexOf(chord.quality) >= COMMON_QUALITIES) {
      const b = button(chord.quality.label, () => {}, 'pick-chip');
      b.setAttribute('aria-pressed', 'true');
      qBtns.push(b);
    }
    quals.replaceChildren(...qBtns, more);
    result.replaceChildren(chordView(input.value.trim(), instrumentOpts()));
  }

  input.addEventListener('input', () => {
    const v = input.value.trim();
    if (!v) return;
    go(v);
  });
  draw();
}

// ---------- Routing ----------

let lastHash = '';
let prevHash = '';
async function route() {
  const hash = location.hash || '#/';
  if (leaveGuard && hash !== lastHash) {
    if (!leaveGuard()) {
      // Stay: put the editor's address back.
      history.pushState(null, '', lastHash);
      return;
    }
    leaveGuard = null;
  }
  prevHash = lastHash;
  if (['list', 'artist'].includes(document.body.dataset.screen) && lastHash !== hash && /^#\/(song|artist|no-artist)(\/|$)/.test(hash)) {
    savedScroll.set(lastHash, window.scrollY);
  }
  lastHash = hash;
  leaveScreen();
  const path = hash.slice(1).split('?')[0];
  let m;
  if ((m = /^\/song\/(.+)$/.exec(path))) await showSong(decodeURIComponent(m[1]));
  else if ((m = /^\/set\/([^/]+)\/(\d+)$/.exec(path))) await showSetSong(decodeURIComponent(m[1]), Number(m[2]));
  else if ((m = /^\/set\/([^/]+)$/.exec(path))) await showSetlist(decodeURIComponent(m[1]));
  else if (path === '/artists') await showArtists();
  else if ((m = /^\/artist\/(.+)$/.exec(path))) await showArtist(decodeURIComponent(m[1]));
  else if (path === '/no-artist') await showArtist('');
  else if (path === '/sets') await showSetlists();
  else if ((m = /^\/file\/(.+)$/.exec(path))) await showFile(decodeURIComponent(m[1]));
  else if ((m = /^\/edit\/(.+)$/.exec(path))) await showEdit(decodeURIComponent(m[1]));
  else if (path === '/new') await showEdit(null);
  else if (path === '/chords') showChords(null);
  else if ((m = /^\/chords\/(.+)$/.exec(path))) showChords(decodeURIComponent(m[1]));
  else await showList();
}

$('#back').onclick = () => {
  if (history.length > 1) history.back();
  else location.hash = '#/';
};
window.addEventListener('hashchange', route);

// Files shared to the app from Android's share menu.
async function checkInbox() {
  const items = await takeInbox();
  if (!items.length) return false;
  const files = items.map((it) => {
    const name = it.name || 'Shared song.txt';
    return new File([it.data], name, { type: it.type || (fileKind(name) ? '' : 'text/plain') });
  });
  const added = await importFiles(files);
  history.replaceState(null, '', location.pathname + (added.length === 1 ? '#/song/' + added[0].id : '#/'));
  toast(added.length === 1 ? 'Song added' : added.length + ' songs added');
  return true;
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}

// Songs added before albums existed may name one in their header: read it once.
async function readAlbums() {
  if (settings.albumsRead) return;
  const found = [];
  for (const s of await listSongs()) {
    const album = s.album === undefined && songInfo(s.text).album;
    if (album) found.push({ ...s, album });
  }
  if (found.length) await putSongs(found);
  settings.albumsRead = true;
  saveSettings();
}

(async () => {
  await readAlbums().catch((e) => console.warn('Albums not read', e));
  if (new URLSearchParams(location.search).has('shared')) await checkInbox();
  route();
})();
