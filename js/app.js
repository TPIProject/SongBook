import { parseSong, songInfo } from './parser.js';
import { renderSong } from './render.js';
import { listSongs, getSong, putSong, putSongs, deleteSong, newId, takeInbox, askPersistent } from './store.js';
import {
  searchSongs, allTags, addTag, removeTag, buildExport, exportFileName, parseExport, planImport,
} from './library.js';

const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const fileInput = $('#file-input');
const backupInput = $('#backup-input');

const SAMPLES = ['samples/morning-road.txt', 'samples/waltz-in-bars.txt'];

// Viewer settings, remembered on this device.
const settings = Object.assign(
  { fontSize: 18, bars: true, layout: 'formatted', sort: 'title', lastExportAt: 0 },
  JSON.parse(localStorage.getItem('songbook.settings') || '{}')
);
function saveSettings() {
  localStorage.setItem('songbook.settings', JSON.stringify(settings));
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

async function importFiles(files) {
  const added = [];
  for (const file of files) {
    const text = await readText(file);
    const info = songInfo(text, file.name);
    const song = { id: newId(), ...info, text, fileName: file.name, importedAt: Date.now() };
    await putSong(song);
    added.push(song);
  }
  if (added.length) askPersistent();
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

// ---------- Screens ----------

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2200);
}

function setHeader({ title, back }) {
  $('#title').textContent = title;
  $('#back').hidden = !back;
}

// What the library screen shows; kept while you open a song and come back.
const listState = { q: '', tag: null, scroll: 0 };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

async function showList() {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  const songs = await listSongs();
  view.replaceChildren();

  const actions = el('div', 'list-actions');
  const importBtn = el('button', 'primary', 'Import text files');
  importBtn.onclick = () => fileInput.click();
  actions.append(importBtn);
  view.append(actions);

  if (!songs.length) {
    const empty = el('div', 'empty');
    empty.innerHTML =
      '<p>No songs yet.</p><p>Import plain text files with chords on their own line above the lyrics. ' +
      'See the format guide in the README, or start with two example songs.</p>';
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

  // Search box
  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = 'Search title, artist or lyrics';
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

  // Count and sort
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
  bar.append(count, sortSel);
  view.append(bar);

  const ul = el('ul', 'song-list');
  view.append(ul);

  const drawResults = () => {
    const results = searchSongs(songs, listState.q, { tag: listState.tag, sort: settings.sort });
    const filtered = listState.q.trim() || listState.tag;
    count.textContent = filtered
      ? plural(results.length, 'match', 'matches') + ' of ' + songs.length
      : plural(songs.length, 'song', 'songs');
    ul.replaceChildren();
    if (!results.length) {
      ul.append(el('li', 'no-results', 'No songs match.'));
      return;
    }
    for (const { song: s, snippet } of results) {
      const li = el('li');
      const a = el('a');
      a.href = '#/song/' + s.id;
      a.append(el('span', 'song-title', s.title));
      if (s.artist) a.append(el('span', 'song-artist', s.artist));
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
      li.append(a);
      ul.append(li);
    }
  };
  search.oninput = () => { listState.q = search.value; drawResults(); };
  drawResults();

  view.append(backupPanel(songs));

  if (listState.scroll) {
    window.scrollTo(0, listState.scroll);
    listState.scroll = 0;
  }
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
    'Songs are stored on this device only. Export the library to keep a copy or to move it to another device. ' + last + '.';
  const btns = el('div', 'list-actions');
  const exp = el('button', null, 'Export library');
  exp.onclick = () => exportLibrary(songs);
  const imp = el('button', null, 'Import backup');
  imp.onclick = () => backupInput.click();
  btns.append(exp, imp);
  box.append(note, btns);
  return box;
}

function exportLibrary(songs) {
  const data = JSON.stringify(buildExport(songs), null, 1);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  settings.lastExportAt = Date.now();
  saveSettings();
  toast(plural(songs.length, 'song', 'songs') + ' exported');
  if (document.body.dataset.screen === 'list') route();
}

async function importBackup(file) {
  let incoming;
  try {
    ({ songs: incoming } = parseExport(await file.text()));
  } catch (e) {
    toast(e.message);
    return;
  }
  const plan = planImport(await listSongs(), incoming);
  if (plan.toSave.length) await putSongs(plan.toSave);
  askPersistent();
  const parts = [];
  if (plan.added) parts.push(plural(plan.added, 'song', 'songs') + ' added');
  if (plan.updated) parts.push(plan.updated + ' updated');
  if (plan.unchanged) parts.push(plan.unchanged + ' already here');
  toast(parts.join(', ') || 'The backup is empty');
  if (location.hash.startsWith('#/song/')) location.hash = '#/';
  else route();
}

backupInput.addEventListener('change', async () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (file) await importBackup(file);
});

function metaChips(meta) {
  const wrap = document.createElement('div');
  wrap.className = 'meta';
  const fields = [
    ['key', 'Key'], ['time', 'Time'], ['tempo', 'Tempo'], ['capo', 'Capo'], ['tuning', 'Tuning'],
  ];
  for (const [k, label] of fields) {
    if (!meta[k]) continue;
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.innerHTML = `<b></b> <span></span>`;
    chip.firstChild.textContent = label;
    chip.lastChild.textContent = meta[k] + (k === 'tempo' && /^\d+$/.test(meta[k]) ? ' bpm' : '');
    wrap.append(chip);
  }
  return wrap;
}

function toggle(label, on, onChange) {
  const b = document.createElement('button');
  b.className = 'toggle';
  b.textContent = label;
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
    wrap.append(add);
  };
  draw();
  return wrap;
}

async function showSong(id) {
  const song = await getSong(id);
  if (!song) { location.hash = '#/'; return; }
  document.body.dataset.screen = 'song';
  setHeader({ title: song.title, back: true });
  const parsed = parseSong(song.text);
  view.replaceChildren();

  const head = document.createElement('div');
  head.className = 'song-head';
  const h = document.createElement('h2');
  h.textContent = song.title;
  head.append(h);
  if (song.artist) {
    const a = document.createElement('div');
    a.className = 'artist';
    a.textContent = song.artist;
    head.append(a);
  }
  head.append(metaChips(parsed.meta));
  head.append(tagEditor(song));
  view.append(head);

  const tools = document.createElement('div');
  tools.className = 'tools';
  const smaller = document.createElement('button');
  smaller.textContent = 'A−';
  smaller.setAttribute('aria-label', 'Smaller text');
  const bigger = document.createElement('button');
  bigger.textContent = 'A+';
  bigger.setAttribute('aria-label', 'Larger text');
  const applySize = () => view.style.setProperty('--song-size', settings.fontSize + 'px');
  smaller.onclick = () => { settings.fontSize = Math.max(12, settings.fontSize - 2); applySize(); saveSettings(); };
  bigger.onclick = () => { settings.fontSize = Math.min(40, settings.fontSize + 2); applySize(); saveSettings(); };
  applySize();
  tools.append(smaller, bigger);

  const body = document.createElement('div');
  const draw = () => {
    body.replaceChildren();
    if (settings.layout === 'text') {
      const pre = document.createElement('pre');
      pre.className = 'raw';
      pre.textContent = song.text;
      body.append(pre);
    } else {
      body.append(renderSong(parsed, { bars: settings.bars }));
    }
  };

  if (parsed.hasBars) {
    tools.append(toggle('Bars', settings.bars, (v) => { settings.bars = v; saveSettings(); draw(); }));
  }
  tools.append(
    toggle('Original text', settings.layout === 'text', (v) => {
      settings.layout = v ? 'text' : 'formatted';
      saveSettings();
      draw();
    })
  );

  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  const del = document.createElement('button');
  del.className = 'danger';
  del.textContent = 'Delete';
  del.onclick = async () => {
    if (!confirm(`Delete "${song.title}" from this device?`)) return;
    await deleteSong(song.id);
    location.hash = '#/';
    toast('Song deleted');
  };
  tools.append(spacer, del);
  view.append(tools, body);
  draw();
  window.scrollTo(0, 0);
}

async function route() {
  const m = /^#\/song\/(.+)$/.exec(location.hash);
  if (m && document.body.dataset.screen === 'list') listState.scroll = window.scrollY;
  if (m) await showSong(decodeURIComponent(m[1]));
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
  const files = items.map((it) => new File([it.data], it.name || 'Shared song.txt', { type: 'text/plain' }));
  const added = await importFiles(files);
  history.replaceState(null, '', location.pathname + (added.length === 1 ? '#/song/' + added[0].id : '#/'));
  toast(added.length === 1 ? 'Song added' : added.length + ' songs added');
  return true;
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

(async () => {
  if (new URLSearchParams(location.search).has('shared')) await checkInbox();
  route();
})();
