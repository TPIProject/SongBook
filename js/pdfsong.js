// Turns a PDF saved from Ultimate Guitar into song text. Its pages are
// pictures of a fixed design: "<title> by <artist>" and a line under it,
// strumming patterns, then the song in Roboto Mono. All sizes below are pixels
// of those pictures (A4 at 192 dpi).

import { loadPdfjs } from './viewers.js';
import { sheetText } from './templates.js';
import { LOOKALIKES, fixLookalikes, gridReader, inkBands, readGridPage, readProportional, readStrumRow } from './sheetreader.js';

const SCALE = 1588 / 595.28;
const LEFT = 151;
const RIGHT = 1400; // the site's logo is to the right of this
const FOOTER = 105; // height of the strip with "Page 1/3"
const BODY = { size: 26, pitch: 36.4, ascent: 25, descent: 8 };
const TITLE_SIZE = 48;
const LABEL_SIZE = 24;
const BEAT_SIZE = 20;

const FONTS = [
  { family: 'Sheet Mono', file: 'roboto-mono', weights: [400, 700] },
  { family: 'Sheet Sans', file: 'open-sans', weights: [400, 600] },
];
const SUBSETS = {
  latin: 'U+0000-00FF, U+2000-206F, U+20AC, U+2122',
  'latin-ext': 'U+0100-02BA',
  cyrillic: 'U+0400-045F, U+0490-0491',
};

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i));
// Left out: ď, ľ and ’, which can't be told from d, l and ' at this size.
const LETTERS = [
  ...range(0x21, 0x7e),
  ...'¡¿°´–—“”…•©',
  ...range(0xc0, 0xff),
  ...'ĀāĂăĄąĆćČčĎĐđĒēĖėĘęĚěĞğĪīĮįİıĶķĹĺĻļĽŁłŃńŅņŇňŌōŐőŒœŔŕŘřŚśŞşŠšŢţŤťŪūŮůŰűŲųŸŹźŻżŽžȘșȚț',
  ...range(0x410, 0x44f).filter((c) => !Object.values(LOOKALIKES).includes(c)),
];

let fontsPromise = null;
function loadFonts() {
  fontsPromise ||= Promise.all(
    FONTS.flatMap(({ family, file, weights }) =>
      weights.flatMap((weight) =>
        Object.entries(SUBSETS).map(async ([subset, unicodeRange]) => {
          const url = new URL(`../vendor/fonts/${file}-${subset}-${weight}-normal.woff2`, import.meta.url).href;
          document.fonts.add(await new FontFace(family, `url(${url})`, { weight: String(weight), unicodeRange }).load());
        })
      )
    )
  ).catch((e) => { fontsPromise = null; throw e; });
  return fontsPromise;
}

function glyphs(family, weights, size, letters) {
  const canvas = document.createElement('canvas');
  const width = (canvas.width = size * 2);
  const height = (canvas.height = Math.ceil(size * 1.8));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const left = Math.floor(size / 2);
  const base = Math.round(size * 1.3);
  return weights.flatMap((weight) => {
    ctx.font = `${weight} ${size}px "${family}"`;
    return letters.map((ch) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillText(ch, left, base);
      const px = ctx.getImageData(0, 0, width, height).data;
      const data = new Float32Array(width * height);
      for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3] / 255;
      return { ch, weight, advance: ctx.measureText(ch).width, width, height, left, base, data };
    });
  });
}

// A page as ink: 0 paper, 1 the design's text colour (#212121) or darker.
async function pagePicture(page) {
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, (255 - px[i * 4 + 1]) / 222);
  return { width, height, data };
}

// The thin grey line under the title, or -1. Tells this design from others.
function findRule(img) {
  for (let y = 140; y < 450; y++) {
    let n = 0;
    for (let x = LEFT + 5; x < RIGHT; x++) {
      const v = img.data[y * img.width + x];
      if (v > 0.1 && v < 0.6) n++;
    }
    if (n > (RIGHT - LEFT - 5) * 0.98) return y;
  }
  return -1;
}

// First and last inked column of a strip, plus one; null when it is empty.
function inkSpan(img, { top, bottom }, x0, x1, ink) {
  let first = -1;
  let last = -1;
  for (let x = x0; x < x1; x++) {
    for (let y = top; y < bottom; y++) {
      if (img.data[y * img.width + x] > ink) { if (first < 0) first = x; last = x; break; }
    }
  }
  return first < 0 ? null : [first, last + 1];
}

function readSans(img, letters, size, x0, x1, bases, good = 0.12) {
  let best = null;
  for (const base of bases) {
    const r = readProportional(img, letters, { x0, x1, base, ascent: Math.round(size * 0.85), descent: Math.round(size * 0.28) });
    if (!best || r.cost < best.cost) best = r;
    if (best.cost < good) break;
  }
  return best;
}

// "<title> by <artist>", the artist in bold. Long ones may take more lines.
function readTitle(img, rule) {
  const letters = glyphs('Sheet Sans', [400, 600], TITLE_SIZE, [' ', ...LETTERS]);
  let text = '';
  const weights = [];
  for (const band of inkBands(img, { x0: LEFT, x1: RIGHT, y0: 40, y1: rule - 2 })) {
    if (band.bottom - band.top < 20) continue;
    const span = inkSpan(img, band, LEFT, RIGHT, 0.5);
    // The band ends at the baseline, or below it if a letter hangs down.
    const bases = [11, 10, 12, 0, 1, 9, 13, 2].map((d) => band.bottom - d);
    const r = readSans(img, letters, TITLE_SIZE, LEFT, span[1], bases);
    if (r.cost > 0.2) return null;
    if (text) { text += ' '; weights.push(0); }
    text += r.text;
    weights.push(...r.weights);
  }
  // The last " by " with nothing but bold letters after it.
  for (let i = text.length - 4; i > 0; i--) {
    if (text.slice(i, i + 4) !== ' by ') continue;
    const bold = [...text.slice(i + 4)].every((c, k) => c === ' ' || weights[i + 4 + k] > 500);
    if (bold && weights[i + 1] < 500) return { title: fixSans(text.slice(0, i).trim()), artist: fixSans(text.slice(i + 4).trim()) };
  }
  return null;
}

// A capital I between small letters is an l: they are nearly the same here.
const fixSans = (s) => fixLookalikes(s.replace(/(?<=\p{Ll})I(?=\p{Ll}|(?!\p{L}))/gu, 'l'));

const nameCase = (s) => s.toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

// The bold name and grey "102 bpm" over a pattern.
function readStrumLabel(img, band, letters) {
  const dark = inkSpan(img, band, LEFT, RIGHT, 0.75);
  const all = inkSpan(img, band, LEFT, RIGHT, 0.2);
  const bases = [7, 6, 0, 1, 8, 5, -1].map((d) => band.bottom - d);
  const out = { name: '', bpm: null };
  if (!all) return out;
  if (dark) {
    const r = readSans(img, letters, LABEL_SIZE, LEFT, dark[1], bases, 0.15);
    if (r.cost > 0.25) return out;
    out.name = nameCase(fixLookalikes(r.text.trim())).replace(/[|}]/g, '');
  }
  const from = dark ? dark[1] + 1 : LEFT;
  if (all[1] - from > 20) {
    const grey = { ...img, data: img.data.slice() };
    for (let y = band.top - 4; y < band.bottom + 10; y++) {
      for (let x = from; x < all[1]; x++) grey.data[y * img.width + x] = Math.min(1, grey.data[y * img.width + x] * 2.05);
    }
    const start = inkSpan(img, band, from, all[1], 0.2)[0] - 1;
    const r = readSans(grey, letters, LABEL_SIZE, start, all[1], bases, 0.15);
    const m = /(\d{2,3})\s*bpm/i.exec(r.text);
    if (m && r.cost < 0.3) out.bpm = Number(m[1]);
  }
  return out;
}

// Patterns between the title and the song: arrows, beat labels, note stems.
function readStrums(img, y0, y1) {
  const bands = inkBands(img, { x0: LEFT, x1: RIGHT, y0, y1 });
  const height = (b) => b.bottom - b.top;
  const label = glyphs('Sheet Sans', [400, 600], LABEL_SIZE, [' ', ...LETTERS]);
  const digits = glyphs('Sheet Sans', [400], BEAT_SIZE, [...'123456789&']);
  const out = [];
  let after = -1; // band that ended the last pattern
  for (let i = 0; i + 2 < bands.length; i++) {
    const [arrows, labels, stems] = bands.slice(i, i + 3);
    if (height(arrows) < 28 || height(arrows) > 46 || height(labels) > 22 || labels.top - arrows.bottom > 20) continue;
    if (stems.top - labels.bottom > 14 || height(stems) < 12) continue;
    // A label starts at its stem, give or take a few pixels.
    const isBeat = (x) => {
      const span = inkSpan(img, labels, x - 9, x + 16, 0.4);
      if (!span) return false;
      const tries = [3, 2, 1, 0].map((d) => readSans(img, digits, BEAT_SIZE, span[0] - d, span[1], [0, 1, -1].map((dy) => labels.bottom - dy), 0));
      return /^\d/.test(tries.sort((a, b) => a.cost - b.cost)[0].text);
    };
    const beats = readStrumRow(img, arrows, stems, isBeat);
    const continued = after === i - 1 && out.length > 0;
    if (beats && continued) out[out.length - 1].beats.push(...beats);
    else if (beats) {
      const above = inkBands(img, { x0: LEFT, x1: RIGHT, y0: after < 0 ? y0 : bands[after].bottom + 1, y1: arrows.top - 2, ink: 0.3 })
        .filter((b) => height(b) >= 10)
        .pop();
      out.push({ ...(above ? readStrumLabel(img, above, label) : { name: '', bpm: null }), beats });
    }
    after = i + 2;
    i += 2;
  }
  return out;
}

/** Song text of an Ultimate Guitar PDF, or null for any other PDF. */
export async function readPdfSong(blob) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const first = await doc.getPage(1);
    if ((await first.getTextContent()).items.some((t) => t.str.trim())) return null;
    let img = await pagePicture(first);
    const rule = findRule(img);
    if (rule < 0) return null;
    await loadFonts();
    const heading = readTitle(img, rule);
    if (!heading) return null;

    const reader = gridReader(glyphs('Sheet Mono', [400, 700], BODY.size, LETTERS), BODY);
    const pages = [];
    let strums = [];
    for (let n = 1; n <= doc.numPages; n++) {
      if (n > 1) img = await pagePicture(await doc.getPage(n));
      const y0 = n > 1 ? 0 : rule + 4;
      const lines = readGridPage(img, reader, { x0: LEFT, pitch: BODY.pitch, y0, y1: img.height - FOOTER });
      if (n === 1) strums = readStrums(img, y0, lines.length ? lines[0].base - BODY.ascent : img.height - FOOTER);
      pages.push(lines.map((l) => ({ gap: l.gap, text: l.bold ? l.text : fixLookalikes(l.text) })));
      await new Promise((r) => setTimeout(r)); // let the screen breathe
    }
    if (!pages.some((p) => p.length)) return null;
    return sheetText({ ...heading, strums, pages });
  } finally {
    task.destroy();
  }
}
