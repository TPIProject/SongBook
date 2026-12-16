// Service worker: keeps the app working offline and receives songs shared
// from Android's share menu.

const CACHE = 'songbook-v2';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/parser.js',
  'js/render.js',
  'js/store.js',
  'js/library.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'samples/morning-road.txt',
  'samples/waltz-in-bars.txt',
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
  );
});

function putInInbox(entries) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('songbook', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { autoIncrement: true });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const t = req.result.transaction('inbox', 'readwrite');
      for (const e of entries) t.objectStore('inbox').add(e);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    };
  });
}

async function handleShare(request) {
  const form = await request.formData();
  const entries = [];
  for (const f of form.getAll('songs')) {
    if (f && typeof f === 'object') entries.push({ name: f.name, data: await f.arrayBuffer() });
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
  // Network first, so updates show up; cache when offline.
  event.respondWith(
    fetch(req)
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
