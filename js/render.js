// Turns a parsed song into DOM.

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
    atom.append(el('span', 'lyric', a.text || (a.chord ? '\u00a0' : '')));
    if (a.chord && !a.text.trim()) atom.classList.add('chord-on-space');
    if (a.hang) atom.classList.add('hang');
    word.append(atom);
    if (space) word = null;
  }
  if (!hasChords) line.classList.add('lyrics-only');
  return line;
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
  return b;
}

// Bars shown as plain chords-over-lyrics when bar mode is off.
function barsAsLine(item) {
  if (!item.withLyrics) {
    const line = el('div', 'cl-line chords-only');
    item.bars.forEach((bar, i) => {
      if (i) line.append(el('span', 'bar-sep', '|'));
      for (const c of bar.chords) line.append(chordSpan(c.name));
    });
    return line;
  }
  let lyric = '';
  const chords = [];
  for (const bar of item.bars) {
    if (lyric) lyric += ' ';
    const start = lyric.length;
    lyric += bar.lyric || '';
    for (const c of bar.chords) chords.push({ name: c.name, pos: start + Math.min(c.pos, (bar.lyric || '').length) });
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
