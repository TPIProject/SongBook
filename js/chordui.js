// Chord finder pieces: guitar diagrams, piano keys and a short sound.

import { parseChord, guitarShapes, pianoNotes, inversionCount, midiName, shapeMidi, TUNING } from './chords.js';
import { prettyChord } from './render.js';

const SVG = 'http://www.w3.org/2000/svg';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

const pretty = (n) => n.replace(/#/g, '♯').replace(/b/g, '♭');

// ---------- Sound ----------

let audio = null;
/** The app's one audio context, ready to play. Call it from a tap. */
export function audioContext() {
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === 'suspended') audio.resume();
  return audio;
}

/** Plays MIDI notes; strum spreads them out like a guitar. */
export function playNotes(midis, { strum = 0 } = {}) {
  try {
    audioContext();
    const now = audio.currentTime + 0.02;
    const master = audio.createGain();
    master.gain.value = 0.5 / Math.max(3, midis.length);
    master.connect(audio.destination);
    midis.forEach((m, i) => {
      const t = now + i * strum;
      const osc = audio.createOscillator();
      osc.type = strum ? 'sawtooth' : 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (m - 69) / 12);
      const filter = audio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(strum ? 3000 : 2500, t);
      filter.frequency.exponentialRampToValueAtTime(600, t + 1.2);
      const g = audio.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (strum ? 2.2 : 2.6));
      osc.connect(filter).connect(g).connect(master);
      osc.start(t);
      osc.stop(t + 2.8);
    });
  } catch {
    /* no sound available */
  }
}

// ---------- Guitar ----------

/** A chord box for one guitar shape. */
export function guitarDiagram(shape, chord) {
  const FRETS = 4;
  const x0 = 30, gap = 14, y0 = 26, fh = 20;
  const w = x0 + gap * 5 + 14;
  const h = y0 + fh * FRETS + 22;
  const s = svg('svg', { viewBox: `0 0 ${w} ${h}`, class: 'gdiag', role: 'img' });
  const xs = (i) => x0 + i * gap;
  const base = shape.baseFret;

  // Strings and frets
  for (let i = 0; i < 6; i++) s.append(svg('line', { x1: xs(i), y1: y0, x2: xs(i), y2: y0 + fh * FRETS, class: 'g-string' }));
  for (let f = 0; f <= FRETS; f++) {
    s.append(svg('line', { x1: xs(0), y1: y0 + f * fh, x2: xs(5), y2: y0 + f * fh, class: f === 0 && base === 1 ? 'g-nut' : 'g-fret' }));
  }
  if (base > 1) s.append(svg('text', { x: xs(0) - 7, y: y0 + fh * 0.5 + 4, class: 'g-basefret', 'text-anchor': 'end' }, base + 'fr'));

  // Barre
  if (shape.barre) {
    const y = y0 + (shape.barre.fret - base + 0.5) * fh;
    s.append(svg('rect', { x: xs(shape.barre.from) - 6, y: y - 6, width: xs(shape.barre.to) - xs(shape.barre.from) + 12, height: 12, rx: 6, class: 'g-dot' }));
  }

  shape.frets.forEach((f, i) => {
    const note = f >= 0 ? (TUNING[i] + f) % 12 : null;
    const isRoot = note === chord.rootPc;
    if (f < 0) {
      s.append(svg('text', { x: xs(i), y: y0 - 8, class: 'g-mark', 'text-anchor': 'middle' }, '×'));
    } else if (f === 0) {
      s.append(svg('circle', { cx: xs(i), cy: y0 - 12, r: 4, class: isRoot ? 'g-open root' : 'g-open' }));
    } else if (!(shape.barre && f === shape.barre.fret && i >= shape.barre.from && i <= shape.barre.to && !isRoot)) {
      s.append(svg('circle', { cx: xs(i), cy: y0 + (f - base + 0.5) * fh, r: 5.5, class: isRoot ? 'g-dot root' : 'g-dot' }));
    }
    // Note names under the strings
    if (f >= 0) {
      s.append(svg('text', { x: xs(i), y: y0 + fh * FRETS + 15, class: 'g-note', 'text-anchor': 'middle' }, pretty(midiName(TUNING[i] + f, chord))));
    }
  });
  const label = shape.frets.map((f) => (f < 0 ? 'x' : f)).join(' ');
  s.setAttribute('aria-label', `${prettyChord(chord.name)} on guitar: ${label}`);
  return s;
}

function positionLabel(shape) {
  return shape.position === 0 ? 'Open' : 'Fret ' + shape.position;
}

// ---------- Piano ----------

const BLACK = new Set([1, 3, 6, 8, 10]);

/** A piano keyboard with the given MIDI notes marked. */
export function pianoKeyboard(midis, chord) {
  const lo = Math.min(...midis), hi = Math.max(...midis);
  let start = lo - (lo % 12); // C at or below
  let end = hi + (11 - (hi % 12)); // B at or above
  if (end - start < 23) end = start + 23; // at least two octaves
  const ww = 24, wh = 110, bw = 15, bh = 68;
  const whites = [];
  for (let m = start; m <= end; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const s = svg('svg', { viewBox: `0 0 ${whites.length * ww + 2} ${wh + 2}`, class: 'piano', role: 'img' });
  const on = new Set(midis);
  const xOf = new Map();
  whites.forEach((m, i) => {
    xOf.set(m, 1 + i * ww);
    s.append(svg('rect', { x: 1 + i * ww, y: 1, width: ww, height: wh, rx: 3, class: on.has(m) ? 'key white on' : 'key white' }));
    if (m % 12 === 0) s.append(svg('text', { x: 1 + i * ww + ww / 2, y: wh - 4, class: 'key-c', 'text-anchor': 'middle' }, 'C' + (Math.floor(m / 12) - 1)));
  });
  for (let m = start; m <= end; m++) {
    if (!BLACK.has(m % 12)) continue;
    const x = xOf.get(m - 1) + ww - bw / 2;
    s.append(svg('rect', { x, y: 1, width: bw, height: bh, rx: 2, class: on.has(m) ? 'key black on' : 'key black' }));
  }
  // Labels on the pressed keys
  for (const m of midis) {
    const black = BLACK.has(m % 12);
    const cx = black ? xOf.get(m - 1) + ww : xOf.get(m) + ww / 2;
    const cy = black ? bh - 12 : wh - 22;
    s.append(svg('circle', { cx, cy, r: black ? 7 : 9, class: m % 12 === chord.rootPc ? 'key-dot root' : 'key-dot' }));
    s.append(svg('text', { x: cx, y: cy + 3.5, class: 'key-name', 'text-anchor': 'middle' }, pretty(midiName(m, chord))));
  }
  s.setAttribute('aria-label', `${prettyChord(chord.name)} on piano: ${midis.map((m) => midiName(m, chord)).join(' ')}`);
  return s;
}

const INV_LABEL = ['Root position', '1st inversion', '2nd inversion', '3rd inversion', '4th inversion', '5th inversion'];

// ---------- The whole chord view ----------

/**
 * Shows a chord: its notes, then guitar shapes or piano keys.
 * @param {string} name
 * @param {{instrument: 'guitar'|'piano', onInstrument?: (v) => void}} opts
 * @returns {HTMLElement}
 */
export function chordView(name, opts) {
  const box = el('div', 'chord-view');
  const chord = parseChord(name);
  if (!chord) {
    box.append(el('p', 'muted', name ? `"${name}" is not a chord this finder knows.` : 'Pick a chord.'));
    return box;
  }
  let instrument = opts.instrument === 'piano' ? 'piano' : 'guitar';
  let inversion = 0;

  const head = el('div', 'chord-head');
  const title = el('h2', 'chord-name', prettyChord(chord.name));
  const notes = el('div', 'chord-notes');
  notes.append(el('span', null, chord.notes.map(pretty).join(' · ')));
  notes.append(el('span', 'muted', chord.degrees.map(pretty).join(' ')));
  head.append(title, notes);

  const seg = el('div', 'segmented');
  const instBtns = ['guitar', 'piano'].map((v) => {
    const b = el('button', null, v === 'guitar' ? 'Guitar' : 'Piano');
    b.type = 'button';
    b.onclick = () => {
      instrument = v;
      if (opts.onInstrument) opts.onInstrument(v);
      draw();
    };
    seg.append(b);
    return [v, b];
  });
  const bar = el('div', 'chord-bar');
  bar.append(seg);

  const body = el('div');
  box.append(head, bar, body);

  function draw() {
    for (const [v, b] of instBtns) b.setAttribute('aria-pressed', String(v === instrument));
    body.replaceChildren();
    if (instrument === 'guitar') {
      const shapes = guitarShapes(chord);
      if (!shapes.length) {
        body.append(el('p', 'muted', 'No easy guitar shape found for this chord.'));
        return;
      }
      const grid = el('div', 'gshapes');
      for (const shape of shapes) {
        const card = el('button', 'gshape');
        card.type = 'button';
        card.title = 'Tap to hear it';
        card.append(guitarDiagram(shape, chord), el('span', 'gshape-pos', positionLabel(shape)));
        card.onclick = () => playNotes(shapeMidi(shape.frets), { strum: 0.04 });
        grid.append(card);
      }
      body.append(grid, el('p', 'muted small', 'Tap a shape to hear it. Coloured dots mark the root note.'));
    } else {
      const count = inversionCount(chord);
      const keys = pianoNotes(chord, inversion);
      const wrap = el('div', 'piano-wrap');
      wrap.append(pianoKeyboard(keys, chord));
      const play = el('button', 'primary', '▶ Play');
      play.type = 'button';
      play.onclick = () => playNotes(keys);
      const invRow = el('div', 'chip-row');
      for (let i = 0; i < Math.min(count, INV_LABEL.length); i++) {
        const b = el('button', 'pick-chip', INV_LABEL[i]);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(i === inversion));
        b.onclick = () => { inversion = i; draw(); playNotes(pianoNotes(chord, i)); };
        invRow.append(b);
      }
      const row = el('div', 'chord-bar');
      row.append(play);
      body.append(wrap, row, invRow);
    }
  }
  draw();
  return box;
}
