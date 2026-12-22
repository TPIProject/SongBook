import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixLookalikes, gridReader, readGridPage, readProportional, readStrumRow } from '../js/sheetreader.js';

const picture = (width, height) => ({ width, height, data: new Float32Array(width * height) });
const fill = (img, x0, y0, w, h) => {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) img.data[y * img.width + x] = 1;
};

// A made-up font: every letter is its own pattern of blocks on the baseline.
const PATTERNS = { A: '111101111', B: '100110111', C: '010111010', D: '111010010', E: '101010101' };
function font(advance) {
  return Object.entries(PATTERNS).map(([ch, bits]) => {
    const adv = typeof advance === 'number' ? advance : advance[ch];
    const g = { ch, weight: 400, advance: adv, left: 4, base: 20, ...picture(adv + 8, 26) };
    const cell = Math.floor((adv - 1) / 3);
    [...bits].forEach((b, i) => { if (b === '1') fill(g, 4 + (i % 3) * cell, 2 + Math.floor(i / 3) * 6, cell, 6); });
    return g;
  });
}
function print(img, glyphs, text, x, base) {
  for (const ch of text) {
    const g = glyphs.find((f) => f.ch === ch);
    if (g) for (let y = 0; y < g.height; y++) for (let xx = 0; xx < g.width; xx++) {
      if (g.data[y * g.width + xx]) img.data[(base - g.base + y) * img.width + Math.round(x) - g.left + xx] = 1;
    }
    x += g ? g.advance : glyphs[0].advance;
  }
}

test('reads fixed-width lines with their columns and blank lines', () => {
  const glyphs = font(13);
  const img = picture(300, 260);
  fill(img, 20, 10, 2, 22); // a drawing above the text
  fill(img, 20, 30, 90, 2);
  print(img, glyphs, 'A   B  C', 20, 80);
  print(img, glyphs, 'DEAD BEAD', 20, 110);
  print(img, glyphs, '  E', 20, 171);
  const reader = gridReader(glyphs, { ascent: 19, descent: 5 });
  const lines = readGridPage(img, reader, { x0: 20, pitch: 30 });
  assert.deepEqual(lines.map((l) => [l.text, l.gap]), [['A   B  C', 0], ['DEAD BEAD', 0], ['  E', 1]]);
});

test('reads print with letters of different widths', () => {
  const glyphs = font({ A: 19, B: 13, C: 16, D: 10, E: 22 });
  const img = picture(260, 40);
  print(img, glyphs, 'BADECAB', 12, 30);
  const r = readProportional(img, glyphs, { x0: 12, x1: 122, base: 30, ascent: 19, descent: 4 });
  assert.equal(r.text, 'BADECAB');
  assert.ok(r.cost < 0.1);
});

// Arrows ("D", "U", "-" none, "?" unclear) over note stems.
function strumRow(marks) {
  const img = picture(40 + marks.length * 36, 100);
  [...marks].forEach((m, i) => {
    const x = 20 + i * 36;
    if (m !== '-') fill(img, x - 1, 10, 3, 36);
    if (m === 'D' || m === '?') fill(img, x - 5, 36, 11, 5);
    if (m === 'U' || m === '?') fill(img, x - 5, 14, 11, 5);
    fill(img, x - 1, 70, 2, 20);
  });
  return (isBeat) => readStrumRow(img, { top: 10, bottom: 46 }, { top: 70, bottom: 90 }, (x) => isBeat((x - 20) / 36));
}

test('reads strumming arrows into beats', () => {
  const read = strumRow('D-D--UDU');
  assert.deepEqual(read((slot) => Math.round(slot) % 4 === 0), [['D', '-', 'D', '-'], ['-', 'U', 'D', 'U']]);
});

test('an unclear strumming pattern is left out, not guessed', () => {
  assert.equal(strumRow('D-?-')((slot) => Math.round(slot) === 0), null);
  assert.equal(strumRow('DUDUD')((slot) => Math.round(slot) % 2 === 0), null); // beats of different length
  assert.equal(strumRow('----')((slot) => Math.round(slot) === 0), null);
});

test('Cyrillic letters read as Latin lookalikes are put right', () => {
  assert.equal(fixLookalikes('Tиxo e, a Mope ce cмee'), 'Тихо е, а Море се смее');
  assert.equal(fixLookalikes('Oh, a cape'), 'Oh, a cape');
  assert.equal(fixLookalikes('Coldplay и Щурец'), 'Coldplay и Щурец');
});
