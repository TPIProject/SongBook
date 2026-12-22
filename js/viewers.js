// Viewers for attachments: Guitar Pro (alphaTab), PDF (pdf.js) and pictures.
// The libraries are loaded only when a file is opened.

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const base = new URL('../', import.meta.url);
const vendor = (path) => new URL('vendor/' + path, base).href;

let alphaTabPromise = null;
function loadAlphaTab() {
  if (!alphaTabPromise) {
    alphaTabPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = vendor('alphatab/alphaTab.min.js');
      s.onload = () => resolve(window.alphaTab);
      s.onerror = () => { alphaTabPromise = null; reject(new Error('Could not load the tab viewer.')); };
      document.head.append(s);
    });
  }
  return alphaTabPromise;
}

let pdfjsPromise = null;
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(vendor('pdfjs/pdf.min.mjs')).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = vendor('pdfjs/pdf.worker.min.mjs');
      return lib;
    }).catch((e) => { pdfjsPromise = null; throw e; });
  }
  return pdfjsPromise;
}

const viewerPrefs = Object.assign(
  { gpStaves: 'tab', gpSpeed: 1, gpScale: 1, pdfZoom: 1 },
  JSON.parse(localStorage.getItem('songbook.viewer') || '{}')
);
const savePrefs = () => localStorage.setItem('songbook.viewer', JSON.stringify(viewerPrefs));

/**
 * Guitar Pro viewer with track choice, tab/score switch and playback.
 * @returns {Promise<() => void>} cleanup
 */
export async function showGuitarPro(container, tools, blob) {
  const status = el('div', 'viewer-status', 'Loading tab…');
  container.append(status);
  const at = await loadAlphaTab();
  const data = new Uint8Array(await blob.arrayBuffer());

  const host = el('div', 'gp-host');
  container.append(host);

  const staveProfile = () => (viewerPrefs.gpStaves === 'tab' ? at.StaveProfile.Tab : at.StaveProfile.ScoreTab);
  const api = new at.AlphaTabApi(host, {
    core: {
      fontDirectory: vendor('alphatab/font/'),
      scriptFile: vendor('alphatab/alphaTab.min.js'),
      useWorkers: true,
    },
    display: {
      staveProfile: staveProfile(),
      scale: viewerPrefs.gpScale,
      layoutMode: at.LayoutMode.Page,
    },
    player: {
      playerMode: at.PlayerMode.EnabledSynthesizer,
      soundFont: vendor('alphatab/soundfont/sonivox.sf2'),
      enableCursor: true,
      enableUserInteraction: true,
      scrollOffsetY: -80,
      // Following the cursor starts with the first press of play, so the
      // page doesn't jump away from the buttons when the file opens.
      scrollMode: at.ScrollMode.Off,
    },
  });

  // Track picker
  const trackSel = el('select', 'sort');
  trackSel.setAttribute('aria-label', 'Track');
  trackSel.hidden = true;
  trackSel.onchange = () => {
    const t = api.score.tracks[Number(trackSel.value)];
    if (t) api.renderTracks([t]);
  };

  // Tab only / notes + tab
  const staves = el('button', 'toggle', 'Notes');
  staves.title = 'Show standard notation above the tab';
  staves.setAttribute('aria-pressed', String(viewerPrefs.gpStaves !== 'tab'));
  staves.onclick = () => {
    viewerPrefs.gpStaves = viewerPrefs.gpStaves === 'tab' ? 'scoretab' : 'tab';
    staves.setAttribute('aria-pressed', String(viewerPrefs.gpStaves !== 'tab'));
    savePrefs();
    api.settings.display.staveProfile = staveProfile();
    api.updateSettings();
    api.render();
  };

  // Zoom
  const zoom = (by) => {
    viewerPrefs.gpScale = Math.round(Math.max(0.5, Math.min(2, viewerPrefs.gpScale + by)) * 10) / 10;
    savePrefs();
    api.settings.display.scale = viewerPrefs.gpScale;
    api.updateSettings();
    api.render();
  };
  const smaller = el('button', null, '−');
  smaller.setAttribute('aria-label', 'Zoom out');
  smaller.onclick = () => zoom(-0.1);
  const bigger = el('button', null, '+');
  bigger.setAttribute('aria-label', 'Zoom in');
  bigger.onclick = () => zoom(0.1);

  // Playback
  const play = el('button', 'primary', '▶ Play');
  play.disabled = true;
  play.onclick = () => {
    if (api.settings.player.scrollMode === at.ScrollMode.Off) {
      api.settings.player.scrollMode = at.ScrollMode.Continuous;
      api.updateSettings();
    }
    api.playPause();
  };
  const stop = el('button', null, '■');
  stop.setAttribute('aria-label', 'Stop');
  stop.onclick = () => api.stop();
  const speed = el('select', 'sort');
  speed.setAttribute('aria-label', 'Playback speed');
  for (const v of [0.5, 0.6, 0.75, 0.9, 1, 1.25]) {
    const o = el('option', null, Math.round(v * 100) + '%');
    o.value = String(v);
    speed.append(o);
  }
  speed.value = String(viewerPrefs.gpSpeed);
  speed.onchange = () => {
    viewerPrefs.gpSpeed = Number(speed.value);
    savePrefs();
    api.playbackSpeed = viewerPrefs.gpSpeed;
  };
  const loop = el('button', 'toggle', 'Loop');
  loop.setAttribute('aria-pressed', 'false');
  loop.onclick = () => {
    api.isLooping = !api.isLooping;
    loop.setAttribute('aria-pressed', String(api.isLooping));
  };

  tools.append(trackSel, staves, smaller, bigger, play, stop, speed, loop);

  api.scoreLoaded.on((score) => {
    status.remove();
    trackSel.replaceChildren();
    score.tracks.forEach((t, i) => {
      const o = el('option', null, t.name || 'Track ' + (i + 1));
      o.value = String(i);
      trackSel.append(o);
    });
    trackSel.hidden = score.tracks.length < 2;
  });
  api.playerReady.on(() => {
    play.disabled = false;
    api.playbackSpeed = viewerPrefs.gpSpeed;
  });
  api.playerStateChanged.on((e) => {
    play.textContent = e.state === 1 ? '❚❚ Pause' : '▶ Play';
  });
  api.error.on((e) => {
    status.textContent = 'This file could not be opened. ' + (e?.message || '');
    if (!status.isConnected) container.prepend(status);
  });

  api.load(data);
  return () => {
    try { api.destroy(); } catch { /* already gone */ }
  };
}

/**
 * PDF viewer: pages one under another, fitted to the screen width, drawn
 * when they come near the screen.
 * @returns {Promise<() => void>} cleanup
 */
export async function showPdf(container, tools, blob) {
  const status = el('div', 'viewer-status', 'Loading PDF…');
  container.append(status);
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  const doc = await task.promise;
  status.remove();

  const pagesBox = el('div', 'pdf-pages');
  container.append(pagesBox);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    const wrap = el('div', 'pdf-page');
    wrap.style.aspectRatio = vp.width + ' / ' + vp.height;
    pagesBox.append(wrap);
    pages.push({ page: p, wrap, drawn: 0, task: null });
  }

  const draw = async (entry) => {
    const width = entry.wrap.clientWidth;
    const target = Math.round(width * Math.min(window.devicePixelRatio || 1, 3));
    if (!width || entry.drawn === target) return;
    entry.drawn = target;
    entry.task?.cancel();
    const vp1 = entry.page.getViewport({ scale: 1 });
    const vp = entry.page.getViewport({ scale: target / vp1.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    entry.task = entry.page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp });
    try {
      await entry.task.promise;
      entry.wrap.replaceChildren(canvas);
    } catch { /* cancelled */ }
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) draw(pages.find((p) => p.wrap === e.target));
    },
    { rootMargin: '600px 0px' }
  );
  for (const p of pages) io.observe(p.wrap);

  const applyZoom = () => {
    pagesBox.style.width = Math.round(viewerPrefs.pdfZoom * 100) + '%';
    pct.textContent = Math.round(viewerPrefs.pdfZoom * 100) + '%';
    for (const p of pages) {
      const r = p.wrap.getBoundingClientRect();
      if (r.bottom > -600 && r.top < innerHeight + 600) draw(p);
    }
  };
  const zoom = (by) => {
    viewerPrefs.pdfZoom = Math.round(Math.max(0.5, Math.min(3, viewerPrefs.pdfZoom + by)) * 100) / 100;
    savePrefs();
    applyZoom();
  };
  const smaller = el('button', null, '−');
  smaller.setAttribute('aria-label', 'Zoom out');
  smaller.onclick = () => zoom(-0.25);
  const pct = el('span', 'step-label');
  const bigger = el('button', null, '+');
  bigger.setAttribute('aria-label', 'Zoom in');
  bigger.onclick = () => zoom(0.25);
  const fit = el('button', null, 'Fit width');
  fit.onclick = () => { viewerPrefs.pdfZoom = 1; savePrefs(); applyZoom(); };
  tools.append(smaller, pct, bigger, fit, el('span', 'muted', doc.numPages === 1 ? '1 page' : doc.numPages + ' pages'));
  applyZoom();

  const onResize = () => applyZoom();
  addEventListener('resize', onResize);
  return () => {
    io.disconnect();
    removeEventListener('resize', onResize);
    task.destroy();
  };
}

/** A picture, fitted to the screen width. */
export async function showImage(container, tools, blob) {
  const url = URL.createObjectURL(blob);
  const img = el('img', 'attached-image');
  img.src = url;
  img.alt = '';
  container.append(img);
  return () => URL.revokeObjectURL(url);
}
