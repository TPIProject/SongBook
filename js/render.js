// Turns a parsed song into DOM.

import { buildChart, chordParts } from './chart.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// A chord name; data-chord keeps the plain name for the chord finder.
function chordSpan(name) {
  const s = el('span', 'chord', prettyChord(name));
  s.dataset.chord = name;
  return s;
}

// Pretty chord names: b -> ♭, # -> ♯ (only in the accidental spots).
export function prettyChord(name) {
  return name
    .replace(/^([A-G])#/, '$1♯')
    .replace(/^([A-G])b/, '$1♭')
    .replace(/\/([A-G])#/, '/$1♯')
    .replace(/\/([A-G])b/, '/$1♭');
}

// Repeat signs and endings among the words when bar mode is off (see
// barsAsLine). Lyrics never hold a "|" themselves: that makes a line bars.
const SIGN_RE = /^(\|:|:\||\|\d\.)(x\d+)?$/;
const signText = (sign, count) => sign.replace(/^\|(?=\d)/, '') + (count ? '\u00a0' + count : '');

/**
 * Chords above a lyric line. The line is cut into pieces at each chord and at
 * each space, and pieces of the same word are kept together, so on a narrow
 * screen the line wraps between words and every chord stays over its
 * syllable.
 */
export function renderChordLyric(chords, lyric) {
  const line = el('div', 'cl-line');
  const sorted = [...chords].sort((a, b) => a.pos - b.pos);

  if (!lyric) {
    line.classList.add('chords-only');
    for (const c of sorted) line.append(chordSpan(c.name));
    return line;
  }

  // Segments: [text, chord|null, room]. "room" is how many characters there
  // are until the next chord; with enough room the chord may hang over the
  // following text instead of pushing it apart.
  const segs = [];
  const firstPos = sorted.length ? Math.min(sorted[0].pos, lyric.length) : lyric.length;
  if (firstPos > 0) segs.push([lyric.slice(0, firstPos), null]);
  sorted.forEach((c, i) => {
    const from = Math.min(c.pos, lyric.length);
    const to = i + 1 < sorted.length ? Math.min(sorted[i + 1].pos, lyric.length) : lyric.length;
    const next = i + 1 < sorted.length ? sorted[i + 1].pos : Math.max(lyric.length, c.pos) + 99;
    segs.push([lyric.slice(from, to), c.name, next - c.pos]);
  });

  // Atoms: split segments at spaces; only the first atom carries the chord.
  const atoms = [];
  for (const [text, chord, room] of segs) {
    const parts = text.split(/(\s+)/).filter((p) => p !== '');
    const hang = chord && text.length > 1 && room >= Math.ceil(chord.length * 1.25) + 1;
    if (!parts.length) { atoms.push({ text: '', chord }); continue; }
    parts.forEach((p, i) => atoms.push({ text: p, chord: i === 0 ? chord : null, hang: i === 0 && hang }));
  }

  // Group atoms into words (no break inside a word).
  let word = null;
  const hasChords = sorted.length > 0;
  for (const a of atoms) {
    const space = /^\s+$/.test(a.text);
    if (space || !word) {
      word = el('span', 'word');
      line.append(word);
    }
    const atom = el('span', 'atom');
    if (hasChords) atom.append(a.chord ? chordSpan(a.chord) : el('span', 'chord empty', '\u00a0'));
    const sign = SIGN_RE.exec(a.text);
    if (sign) atom.append(el('span', 'lyric repeat-sign', signText(sign[1], sign[2])));
    else atom.append(el('span', 'lyric', a.text || (a.chord ? '\u00a0' : '')));
    if (a.chord && !a.text.trim()) atom.classList.add('chord-on-space');
    if (a.hang) atom.classList.add('hang');
    word.append(atom);
    if (space) word = null;
  }
  if (!hasChords) line.classList.add('lyrics-only');
  return line;
}

// "x4" at the end of a repeat.
function repeatCount(bar, cls) {
  const s = el('span', cls, 'x' + bar.repeatCount);
  s.title = `Play ${bar.repeatCount} times`;
  return s;
}

function renderBar(bar) {
  const b = el('div', 'bar');
  if (bar.repeatStart) b.classList.add('repeat-start');
  if (bar.repeatEnd) b.classList.add('repeat-end');
  if (bar.time) {
    const [n, d] = bar.time.split('/');
    const ts = el('span', 'timesig');
    ts.append(el('span', null, n), el('span', null, d));
    ts.title = 'Time signature ' + bar.time;
    b.append(ts);
  }
  if (bar.ending) b.append(el('span', 'ending', bar.ending + '.'));
  const body = el('div', 'bar-body');
  if (bar.lyric != null) {
    body.append(renderChordLyric(bar.chords, bar.lyric || '\u00a0'));
  } else {
    const row = el('div', 'bar-chords');
    for (const c of bar.chords) row.append(chordSpan(c.name));
    if (!bar.chords.length) row.append(el('span', 'chord empty', '\u00a0'));
    body.append(row);
  }
  b.append(body);
  if (bar.repeatCount) b.append(repeatCount(bar, 'repeat-count'));
  return b;
}

// Bars shown as plain chords-over-lyrics when bar mode is off.
function barsAsLine(item) {
  if (!item.withLyrics) {
    const line = el('div', 'cl-line chords-only');
    item.bars.forEach((bar, i) => {
      const prev = item.bars[i - 1];
      if (prev && !prev.repeatEnd && !bar.repeatStart) line.append(el('span', 'bar-sep', '|'));
      if (bar.repeatStart) line.append(el('span', 'repeat-sign', '|:'));
      if (bar.ending) line.append(el('span', 'repeat-sign', bar.ending + '.'));
      for (const c of bar.chords) line.append(chordSpan(c.name));
      if (bar.repeatEnd) line.append(el('span', 'repeat-sign', signText(':|', bar.repeatCount && 'x' + bar.repeatCount)));
    });
    return line;
  }
  let lyric = '';
  const chords = [];
  for (const bar of item.bars) {
    if (lyric) lyric += ' ';
    if (bar.repeatStart) lyric += '|: ';
    if (bar.ending) lyric += `|${bar.ending}. `;
    const start = lyric.length;
    lyric += bar.lyric || '';
    for (const c of bar.chords) chords.push({ name: c.name, pos: start + Math.min(c.pos, (bar.lyric || '').length) });
    if (bar.repeatEnd) lyric += ' :|' + (bar.repeatCount ? 'x' + bar.repeatCount : '');
  }
  return renderChordLyric(chords, lyric);
}

/**
 * @param {ReturnType<import('./parser.js').parseSong>} song
 * @param {{bars: boolean}} opts
 */
export function renderSong(song, opts = { bars: true }) {
  const root = el('div', 'song-body');
  let section = root;
  let shownTime = song.meta.time || null;
  for (const item of song.items) {
    switch (item.type) {
      case 'section': {
        section = el('section', 'song-section');
        section.append(el('h3', 'section-label', item.label));
        root.append(section);
        break;
      }
      case 'blank':
        section.append(el('div', 'gap'));
        break;
      case 'line':
        section.append(renderChordLyric(item.chords, item.lyric));
        break;
      case 'comment':
        section.append(el('div', 'comment', item.text));
        break;
      case 'time': {
        section.append(el('div', 'time-change', 'Time ' + item.value));
        shownTime = item.value;
        break;
      }
      case 'tab': {
        const pre = el('pre', 'tab', item.lines.join('\n'));
        section.append(pre);
        break;
      }
      case 'bars': {
        if (opts.bars) {
          const row = el('div', item.withLyrics ? 'bars' : 'bars chords-only');
          if (item.bars.some((b) => b.repeatCount)) row.classList.add('has-counts');
          for (const bar of item.bars) row.append(renderBar(bar));
          section.append(row);
        } else {
          for (const b of item.bars) {
            if (b.time && b.time !== shownTime) {
              section.append(el('div', 'time-change', 'Time ' + b.time));
              shownTime = b.time;
            }
          }
          section.append(barsAsLine(item));
        }
        break;
      }
    }
  }
  return root;
}

// ---------- Chords-only chart ----------

function chartChord(name, parts) {
  const outer = el('span', 'chord chart-chord');
  outer.dataset.chord = name;
  const s = el('span', 'chart-name');
  outer.append(s);
  s.append(el('span', null, parts.root));
  if (parts.accidental) s.append(el('span', 'chart-acc', parts.accidental));
  if (parts.kind) s.append(el('span', 'chart-kind', parts.kind));
  if (parts.bass) s.append(el('span', 'chart-bass', '/' + parts.bass));
  return outer;
}

function chartBar(bar) {
  const b = el('div', 'chart-bar');
  b.style.gridColumnStart = bar.column + 1;
  if (bar.repeatStart) b.classList.add('repeat-start');
  if (bar.repeatEnd) b.classList.add('repeat-end');
  if (bar.ending) {
    b.classList.add('has-ending');
    b.append(el('span', 'chart-ending', bar.ending + '.'));
  }
  if (bar.repeatCount) {
    b.classList.add('has-count');
    b.append(repeatCount(bar, 'chart-count'));
  }
  if (bar.time) {
    const ts = el('span', 'timesig');
    ts.append(...bar.time.split('/').map((n) => el('span', null, n)));
    ts.title = 'Time signature ' + bar.time;
    b.append(ts);
  }
  const row = el('div', 'chart-row');
  row.append(...bar.chords.map((name) => chartChord(name, chordParts(name))));
  b.append(row);
  return b;
}

// How narrow letters may be squeezed before they are made smaller too.
const MIN_SQUEEZE = 0.6;

/**
 * Makes the chords of every bar fit side by side. Chords share the bar evenly
 * while they fit; a fuller bar gets narrower letters, then smaller ones.
 */
function fitChart(root) {
  const rows = [...root.querySelectorAll('.chart-row')];
  // Back to full size first, then all reading, then all writing.
  for (const row of rows) {
    row.style.fontSize = '';
    for (const c of row.children) { c.style.width = ''; c.firstChild.style.transform = ''; }
  }
  const sizes = rows.map((row) => ({
    room: row.clientWidth,
    letter: parseFloat(getComputedStyle(row).fontSize),
    widths: [...row.children].map((c) => c.firstChild.offsetWidth),
  }));
  rows.forEach((row, i) => {
    const { room, letter, widths } = sizes[i];
    if (!room || !widths.length) return;
    const gap = letter * 0.12;
    const slot = room / widths.length;
    const even = widths.every((w, k) => w + (k + 1 < widths.length ? gap : 0) <= slot);
    const scale = Math.min(1, room / (widths.reduce((n, w) => n + w + gap, 0) - gap));
    const squeeze = Math.max(MIN_SQUEEZE, scale);
    if (scale < squeeze) row.style.fontSize = (letter * scale) / squeeze + 'px';
    [...row.children].forEach((c, k) => {
      c.style.width = (even ? slot : (widths[k] + (k + 1 < widths.length ? gap : 0)) * scale) + 'px';
      if (squeeze < 1) c.firstChild.style.transform = `scaleX(${squeeze})`;
    });
  });
}

/** The song as a chart: section labels, bars four to a row, chords only. */
export function renderChart(song) {
  const { sections, guessed } = buildChart(song);
  const root = el('div', 'song-body chart');
  if (guessed) {
    root.append(el('p', 'muted chart-note', 'Some chords have no bar lines, so each of those is shown as one bar. Add bar lines with Edit to get the real bars.'));
  }
  for (const s of sections) {
    const sec = el('section', 'chart-section');
    const head = el('div', 'chart-head');
    if (s.label) head.append(el('h3', 'chart-label', s.label));
    if (s.sameAs) head.append(el('span', 'muted', s.sameAs === s.label ? 'Same chords as the first time' : 'Same chords as ' + s.sameAs));
    else if (!s.bars.length) head.append(el('span', 'muted', 'No chords'));
    if (head.childNodes.length) sec.append(head);
    if (s.bars.length) {
      const grid = el('div', 'chart-bars');
      grid.append(...s.bars.map(chartBar));
      sec.append(grid);
    }
    root.append(sec);
  }
  // Runs when the chart is put on the page, turned, or its text size changes.
  new ResizeObserver(() => fitChart(root)).observe(root);
  return root;
}
