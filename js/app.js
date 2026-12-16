import { parseSong, songInfo } from './parser.js';
import { renderSong } from './render.js';
import { listSongs, getSong, putSong, deleteSong, newId, takeInbox } from './store.js';

const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const fileInput = $('#file-input');

const SAMPLES = ['samples/morning-road.txt', 'samples/waltz-in-bars.txt'];

// Viewer settings, remembered on this device.
const settings = Object.assign(
  { fontSize: 18, bars: true, layout: 'formatted' },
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

async function showList() {
  setHeader({ title: 'SongBook', back: false });
  document.body.dataset.screen = 'list';
  const songs = await listSongs();
  view.replaceChildren();

  const actions = document.createElement('div');
  actions.className = 'list-actions';
  const importBtn = document.createElement('button');
  importBtn.className = 'primary';
  importBtn.textContent = 'Import text files';
  importBtn.onclick = () => fileInput.click();
  actions.append(importBtn);
  view.append(actions);

  if (!songs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.innerHTML =
      '<p>No songs yet.</p><p>Import plain text files with chords on their own line above the lyrics. ' +
      'See the format guide in the README, or start with two example songs.</p>';
    const demo = document.createElement('button');
    demo.textContent = 'Add example songs';
    demo.onclick = importSamples;
    empty.append(demo);
    view.append(empty);
    return;
  }

  const ul = document.createElement('ul');
  ul.className = 'song-list';
  for (const s of songs) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#/song/' + s.id;
    const t = document.createElement('span');
    t.className = 'song-title';
    t.textContent = s.title;
    a.append(t);
    if (s.artist) {
      const ar = document.createElement('span');
      ar.className = 'song-artist';
      ar.textContent = s.artist;
      a.append(ar);
    }
    li.append(a);
    ul.append(li);
  }
  view.append(ul);
}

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
