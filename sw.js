// Service worker: keeps the app working offline and receives songs shared
// from Android's share menu.

const CACHE = 'songbook-v16';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/parser.js',
  'js/templates.js',
  'js/pdfsong.js',
  'js/sheetreader.js',
  'js/render.js',
  'js/chart.js',
  'js/store.js',
  'js/library.js',
  'js/music.js',
  'js/autoscroll.js',
  'js/wakelock.js',
  'js/viewers.js',
  'js/edit.js',
  'js/editor.js',
  'js/chords.js',
  'js/chordui.js',
  'js/strum.js',
  'js/strumui.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'samples/morning-road.txt',
  'samples/waltz-in-bars.txt',
];

// The Guitar Pro and PDF viewers (about 5 MB) and the fonts used to read song
// PDFs. Cached after install without
// holding it up, so attachments open offline too.
const VIEWERS = [
  'vendor/alphatab/alphaTab.min.js',
  'vendor/alphatab/font/Bravura.woff2',
  'vendor/alphatab/font/Bravura.woff',
  'vendor/alphatab/soundfont/sonivox.sf2',
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
  'vendor/fonts/roboto-mono-latin-400-normal.woff2',
  'vendor/fonts/roboto-mono-latin-700-normal.woff2',
  'vendor/fonts/roboto-mono-latin-ext-400-normal.woff2',
  'vendor/fonts/roboto-mono-latin-ext-700-normal.woff2',
  'vendor/fonts/roboto-mono-cyrillic-400-normal.woff2',
  'vendor/fonts/roboto-mono-cyrillic-700-normal.woff2',
  'vendor/fonts/open-sans-latin-400-normal.woff2',
  'vendor/fonts/open-sans-latin-600-normal.woff2',
  'vendor/fonts/open-sans-latin-ext-400-normal.woff2',
  'vendor/fonts/open-sans-latin-ext-600-normal.woff2',
  'vendor/fonts/open-sans-cyrillic-400-normal.woff2',
  'vendor/fonts/open-sans-cyrillic-600-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => caches.open(CACHE))
      .then((c) => Promise.all(VIEWERS.map((u) => c.match(u).then((hit) => hit || c.add(u).catch(() => {})))))
  );
});

function putInInbox(entries) {
  return new Promise((resolve, reject) => {
    // Same version and stores as js/store.js.
    const req = indexedDB.open('songbook', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { autoIncrement: true });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' }).createIndex('songId', 'songId');
      if (!db.objectStoreNames.contains('setlists')) db.createObjectStore('setlists', { keyPath: 'id' });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const t = req.result.transaction('inbox', 'readwrite');
      for (const e of entries) t.objectStore('inbox').add(e);
      t.oncomplete = () => { req.result.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
  });
}

async function handleShare(request) {
  const form = await request.formData();
  const entries = [];
  for (const f of form.getAll('songs')) {
    if (f && typeof f === 'object') entries.push({ name: f.name, type: f.type, data: await f.arrayBuffer() });
  }
  // Plain shared text (e.g. from a notes app) becomes a song too.
  const text = form.get('text');
  if (!entries.length && text) {
    const title = (form.get('title') || 'Shared song').toString();
    entries.push({ name: title + '.txt', data: new TextEncoder().encode(text.toString()).buffer });
  }
  if (entries.length) await putInInbox(entries);
  return Response.redirect('./?shared=1', 303);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Network first, so updates show up; cache when offline. "no-cache" makes
  // the browser check with the server instead of using its own copy, which
  // GitHub Pages lets it keep for 10 minutes.
  const big = url.pathname.includes('/vendor/');
  event.respondWith(
    fetch(req, big ? {} : { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
