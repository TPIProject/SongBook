// Reads the letters off a picture of printed text whose font is known. Some
// sites save songs as PDFs that hold only page pictures; the print is sharp
// and always in the same fonts, so each letter is compared with that font's
// own letters. No DOM access: the caller supplies the font's letters as
// pictures (see js/pdfsong.js), so this is tested in Node.
//
// A picture is { width, height, data } with one value per pixel, 0 (paper) to
// 1 (ink). A glyph is { ch, weight, advance, width, height, left, base, data }:
// a picture whose pen position is `left` pixels in and whose baseline is row
// `base`.

// Cyrillic letters that look exactly like Latin ones. They are read as Latin
// and put right afterwards by the letters around them.
export const LOOKALIKES = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', y: 'у', x: 'х', A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', X: 'Х' };

const CYRILLIC = /[\u0400-\u04FF]/;

/** Puts back Cyrillic letters that were read as their Latin lookalikes. */
export function fixLookalikes(line) {
  if (!CYRILLIC.test(line)) return line;
  return line.replace(/[\p{L}]+/gu, (word) =>
    [...word].every((c) => CYRILLIC.test(c) || LOOKALIKES[c]) ? [...word].map((c) => LOOKALIKES[c] || c).join('') : word
  );
}

const COLS = 4;
const ROWS = 6;

// How much ink each part of a cell holds: a quick first comparison.
function coarse(get, w, h) {
  const out = new Float32Array(COLS * ROWS);
  for (let y = 0; y < h; y++) {
    const r = Math.floor((y * ROWS) / h);
    for (let x = 0; x < w; x++) out[r * COLS + Math.floor((x * COLS) / w)] += get(x, y);
  }
  return out;
}

// Accented letters and the like need to fit clearly better than plain ones:
// at this size a mark is only a few pixels.
const isRare = (ch) => /[^\x20-\x7e\u0400-\u04ff]/.test(ch);

const at = (img, x, y) => (x < 0 || y < 0 || x >= img.width || y >= img.height ? 0 : img.data[y * img.width + x]);

/** Runs of rows with ink between columns x0 and x1: [{ top, bottom }]. */
export function inkBands(img, { x0 = 0, x1 = img.width, y0 = 0, y1 = img.height, ink = 0.5 } = {}) {
  const bands = [];
  let start = -1;
  for (let y = y0; y <= y1; y++) {
    let has = false;
    if (y < y1) for (let x = x0; x < x1 && !has; x++) has = at(img, x, y) > ink;
    if (has && start < 0) start = y;
    if (!has && start >= 0) { bands.push({ top: start, bottom: y }); start = -1; }
  }
  return bands;
}

/**
 * Reader for fixed-width text.
 * @param {object[]} glyphs all with the same advance
 * @param {{ascent:number, descent:number}} size rows above and below the baseline to compare
 */
export function gridReader(glyphs, { ascent, descent }) {
  const cw = glyphs[0].advance;
  const w = Math.round(cw);
  const h = ascent + descent;
  const refs = glyphs.map((g) => {
    const get = (x, y) => at(g, x + g.left, y + g.base - ascent);
    let sum = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum += get(x, y) ** 2;
    // With a pixel to spare all around, for comparing it a pixel off.
    const px = new Float32Array((w + 2) * (h + 2));
    for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) px[(y + 1) * (w + 2) + x + 1] = get(x, y);
    return { g, px, sum, rare: isRare(g.ch) ? 0.012 : 0, rough: coarse(get, w, h) };
  });

  function readCell(img, x, base) {
    const top = base - ascent;
    const cell = new Float32Array(w * h);
    let ink = 0;
    let dark = 0;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const v = at(img, x + xx, top + yy);
      cell[yy * w + xx] = v;
      ink += v * v;
      if (v > 0.5) dark++;
    }
    if (dark < 3) return { ch: ' ', weight: 0, cost: 0, ink: 0 };
    const rough = coarse((xx, yy) => cell[yy * w + xx], w, h);
    const near = refs
      .map((r) => {
        let d = 0;
        for (let i = 0; i < rough.length; i++) d += (rough[i] - r.rough[i]) ** 2;
        return { r, d };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, 16);
    let best = null;
    const compare = (r, dx, dy) => {
      const limit = best ? (best.cost - r.rare) * (ink + r.sum) : Infinity;
      let d = 0;
      for (let yy = 0; yy < h && d < limit; yy++) {
        const from = (yy + 1 - dy) * (w + 2) + 1 - dx;
        for (let xx = 0; xx < w; xx++) d += (cell[yy * w + xx] - r.px[from + xx]) ** 2;
      }
      if (d < limit) best = { ch: r.g.ch, weight: r.g.weight, cost: d / (ink + r.sum) + r.rare, ink };
    };
    for (const { r } of near) compare(r, 0, 0);
    // Not a clear match: also try it a pixel off in each direction.
    if (best.cost > 0.03) {
      for (const { r } of near) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) compare(r, dx, dy);
      }
    }
    return best;
  }

  return {
    /** One line of text. cost is 0 for a perfect match, about 1 for no likeness. */
    readLine(img, x0, base, maxCells = Infinity) {
      const cells = [];
      const n = Math.min(maxCells, Math.floor((img.width - x0) / cw));
      for (let c = 0; c < n; c++) cells.push(readCell(img, Math.round(x0 + c * cw), base));
      const inked = cells.filter((c) => c.ink);
      return {
        text: cells.map((c) => c.ch).join('').trimEnd(),
        cost: inked.length ? inked.reduce((s, c) => s + c.cost, 0) / inked.length : 1,
        bold: inked.length > 0 && inked.filter((c) => c.weight > 500).length > inked.length / 2,
      };
    },
  };
}

/**
 * Reads the fixed-width lines of one page, top to bottom. Bands of ink that
 * are not in this font (headings, drawings) are skipped until the first line
 * that is.
 * @returns {{text:string, bold:boolean, cost:number, base:number, gap:number}[]}
 *   gap is the number of blank lines above.
 */
export function readGridPage(img, reader, { x0, pitch, y0 = 0, y1 = img.height, maxCost = 0.2 }) {
  const bands = inkBands(img, { y0, y1 });
  const lines = [];
  let origin = null; // baseline of the last line read
  for (const band of bands) {
    let tries;
    if (origin == null) {
      if (band.bottom - band.top < pitch * 0.4 || band.bottom - band.top > pitch) continue;
      tries = [];
      for (let b = band.bottom - Math.round(pitch * 0.25); b <= band.bottom + 1; b++) tries.push(b);
    } else {
      // Baselines are a whole number of lines apart.
      const n = Math.max(1, Math.round(((band.top + band.bottom) / 2 + pitch * 0.2 - origin) / pitch));
      const b = Math.round(origin + n * pitch);
      tries = [b, b - 1, b + 1];
    }
    // The first cells are enough to find the baseline.
    let best = null;
    for (const b of tries) {
      const l = reader.readLine(img, x0, b, tries.length > 3 ? 12 : 24);
      if (l.cost < 1 && (!best || l.cost < best.cost - 0.002)) best = { ...l, base: b };
    }
    if (!best) best = { base: tries[0] };
    const line = { ...reader.readLine(img, x0, best.base), base: best.base };
    if (origin == null && (!line.text.trim() || line.cost > maxCost)) continue;
    if (!line.text.trim()) continue;
    line.gap = origin == null ? 0 : Math.max(0, Math.round((line.base - origin) / pitch) - 1);
    origin = line.base;
    lines.push(line);
  }
  return lines;
}

/**
 * Reads one line of ordinary (not fixed-width) print between x0 and x1 by
 * finding the row of letters that explains the ink best.
 * @returns {{text:string, weights:number[], cost:number}} weights per letter, cost
 *   as in readLine
 */
export function readProportional(img, glyphs, { x0, x1, base, ascent, descent }) {
  const top = base - ascent;
  const h = ascent + descent;
  const colInk = [];
  for (let x = x0; x <= x1 + 80; x++) {
    let s = 0;
    for (let y = 0; y < h; y++) s += at(img, x, top + y) ** 2;
    colInk.push(s);
  }
  // Ink in the strip, summed so that any block of it can be had at once.
  const sw = x1 - x0 + 100;
  const ink = new Float32Array(sw * h); // column by column
  const strip = new Float64Array((sw + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < sw; x++) {
      const v = at(img, x0 + x, top + y);
      ink[x * h + y] = v;
      row += v;
      strip[(y + 1) * (sw + 1) + x + 1] = strip[y * (sw + 1) + x + 1] + row;
    }
  }
  const block = (xa, xb, ya, yb) => {
    const a = Math.min(Math.max(xa - x0, 0), sw);
    const b = Math.min(Math.max(xb - x0, 0), sw);
    return strip[yb * (sw + 1) + b] - strip[ya * (sw + 1) + b] - strip[yb * (sw + 1) + a] + strip[ya * (sw + 1) + a];
  };
  const refs = glyphs.map((g) => {
    const adv = Math.round(g.advance);
    const cells = new Float32Array(adv * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < adv; x++) cells[x * h + y] = at(g, x + g.left, y + g.base - ascent);
    const blocks = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) {
      const [xa, xb] = [Math.round((c * adv) / 4), Math.round(((c + 1) * adv) / 4)];
      const [ya, yb] = [Math.round((r * h) / 8), Math.round(((r + 1) * h) / 8)];
      let sum = 0;
      for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) sum += cells[x * h + y];
      const n = (xb - xa) * (yb - ya);
      if (n) blocks.push({ xa, xb, ya, yb, sum, n });
    }
    return { g, adv, cells, blocks, rare: isRare(g.ch) ? 3 : 0 };
  });
  // The least two pictures can differ, from how much ink their blocks hold.
  const atLeast = (r, px, limit) => {
    let d = 0;
    for (const b of r.blocks) {
      d += (block(px + b.xa, px + b.xb, b.ya, b.yb) - b.sum) ** 2 / b.n;
      if (d >= limit) return d;
    }
    return d;
  };
  const sums = [0];
  for (const v of colInk) sums.push(sums[sums.length - 1] + v);
  const inkIn = (from, to) => sums[Math.min(Math.max(to, 0), sums.length - 1)] - sums[Math.min(Math.max(from, 0), sums.length - 1)];
  const LETTER = 1.5; // keeps one wide letter from being read as several
  const states = new Map([[x0, { cost: 0, prev: null, g: null }]]);
  const relax = (x, cost, prev, g) => {
    const s = states.get(x);
    if (!s || cost < s.cost) states.set(x, { cost, prev, g });
  };
  const end = x1;
  let bestEnd = null;
  const total = inkIn(0, x1 - x0) || 1;
  let front = Infinity;
  for (let x = x0; x < end; x++) {
    const s = states.get(x);
    if (!s) continue;
    // Drop readings that already explain much less than the best one nearby.
    front = Math.min(front + colInk[Math.max(0, x - x0)] + 2, s.cost);
    if (s.cost > front + 80) continue;
    for (const r of refs) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = x + dx;
        const nx = px + r.adv;
        if (nx <= x) continue;
        const extra = LETTER + Math.abs(dx) * 0.5 + r.rare;
        // Only a reading that beats the one already found is of use.
        const limit = Math.min(
          0.4 * inkIn(px - x0, nx - x0) + 12,
          (states.get(nx)?.cost ?? Infinity) - s.cost - extra
        );
        if (limit <= 0 || atLeast(r, px, limit) >= limit) continue;
        let d = 0;
        for (let i = 0, j = (px - x0) * h; i < r.cells.length && d < limit; j += h) {
          for (let y = 0; y < h; y++, i++) d += ((ink[j + y] || 0) - r.cells[i]) ** 2;
        }
        if (d >= limit) continue;
        relax(nx, s.cost + d + extra, x, r.g);
      }
    }
  }
  for (const [x, s] of states) if (x >= end && s.g && (!bestEnd || s.cost < states.get(bestEnd).cost)) bestEnd = x;
  if (bestEnd == null) return { text: '', weights: [], cost: 1 };
  const out = [];
  for (let x = bestEnd; states.get(x).g; x = states.get(x).prev) out.unshift(states.get(x).g);
  return { text: out.map((g) => g.ch).join(''), weights: out.map((g) => g.weight), cost: states.get(bestEnd).cost / total };
}

/**
 * A strumming pattern drawn as a row of arrows over a row of beat labels
 * ("1 & 2 &") over a row of note stems, one stem per slot.
 * @param {{top:number,bottom:number}} arrows
 * @param {{top:number,bottom:number}} stems
 * @param {(x:number) => boolean} isBeat whether the label over this stem is a beat number
 * @returns {string[][]|null} the slots of each beat: D down, U up, - none;
 *   null when anything about the drawing is unclear
 */
export function readStrumRow(img, arrows, stems, isBeat) {
  // Stems: columns dark from the top of the row. The beams start lower down.
  const xs = [];
  let from = -1;
  for (let x = 0; x <= img.width; x++) {
    const dark = x < img.width && [1, 3, 5].every((dy) => at(img, x, stems.top + dy) > 0.4);
    if (dark && from < 0) from = x;
    if (!dark && from >= 0) { xs.push(Math.round((from + x - 1) / 2)); from = -1; }
  }
  if (!xs.length) return null;
  const step = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i])) : 24;
  const reach = Math.floor(Math.min(step / 2 - 1, 14));
  if (reach < 5) return null;

  const h = arrows.bottom - arrows.top;
  const widest = (x, y0, y1) => {
    let most = 0;
    for (let y = y0; y < y1; y++) {
      let n = 0;
      for (let xx = x - reach; xx <= x + reach; xx++) if (at(img, xx, y) > 0.5) n++;
      most = Math.max(most, n);
    }
    return most;
  };
  const beats = [];
  let read = 0;
  for (const x of xs) {
    const up = widest(x, arrows.top, arrows.top + Math.round(h * 0.4));
    const down = widest(x, arrows.bottom - Math.round(h * 0.4), arrows.bottom);
    let mark = '-';
    if (up || down) {
      if (up >= down * 1.6) mark = 'U';
      else if (down >= up * 1.6) mark = 'D';
      else return null;
      read++;
    }
    if (isBeat(x)) beats.push([]);
    if (!beats.length) return null;
    beats[beats.length - 1].push(mark);
  }
  const size = beats[0].length;
  return read && size <= 4 && beats.every((b) => b.length === size) ? beats : null;
}
