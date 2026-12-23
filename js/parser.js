// SongBook text parser.
// Turns a plain text song (chords on their own line above the lyrics) into a
// list of items the viewer can render. No DOM access here, so it runs in Node
// for tests as well as in the browser.

import { parseStrum } from './strum.js';

const META_KEYS = {
  title: 'title', t: 'title',
  artist: 'artist', a: 'artist', subtitle: 'artist', st: 'artist',
  key: 'key',
  time: 'time', 'time signature': 'time', meter: 'time',
  tempo: 'tempo', bpm: 'tempo',
  capo: 'capo',
  album: 'album',
  year: 'year',
  tuning: 'tuning',
  tags: 'tags', tag: 'tags',
};

const SECTION_WORDS =
  /^(intro|verse|chorus|pre-?chorus|bridge|outro|solo|interlude|instrumental|refrain|hook|coda|tag|break|ending|riff|tab)(\s*\d+)?(\s*\(.*\))?\s*:?\s*$/i;

// Form letters as in "[A]", "[B]", "A:" or "[A2]". They look like chords, but a
// chord is never written alone in brackets or with a colon.
const SECTION_LETTER = /^[A-H][1-3]?'?$/;

// A chord name: root, optional quality/extensions, optional bass note.
const CHORD_RE =
  /^\(?(?:[A-G](?:#|b|♯|♭)?(?:maj|min|dim|aug|sus|add|m|M|\+|°|ø|Δ|-)?(?:\d{1,2})?(?:(?:maj|min|dim|aug|sus|add|alt|no|M|Δ|b|#|♯|♭|\+|-)\d{0,2})*(?:\(\s*[^)]*\))?(?:\/[A-G](?:#|b|♯|♭)?)?|N\.?C\.?)\)?$/;
const TIME_RE = /^\(?(\d{1,2})\/(\d{1,2})\)?$/;
// Things that may sit on a chord line besides chords.
const CHORD_LINE_EXTRA = /^(?:\/+|-+|\.+|%|x\d+|\(x\d+\)|\*+|:|\d+x|\(\d+x\)|[1-9]\.)$/i;
// First and second endings, written at the start of a bar: "1." "2."
const ENDING_RE = /^[1-9]\.$/;

// How many times to play a repeat, written right after its end sign: ":| x4",
// also "4x", "(x4)", "×4" or with a Cyrillic "х".
const COUNT = '\\s*(?:\\(\\s*)?(?:[xх×]\\s?([1-9]\\d?)|([1-9]\\d?)\\s?[xх×])(?:\\s*\\))?(?![^\\s|])';
const COUNT_RE = new RegExp('^' + COUNT, 'i');
/** A bar sign in a line, with the repeat count that belongs to it. */
export const BAR_SIGN = `:\\|+${COUNT}(?:\\s*\\|+:?)?|:?\\|+:?`;
const COUNTED_END_RE = new RegExp(':\\|+' + COUNT, 'gi');

// Tab staff line, e.g. "e|---0---3---|" or "B ---1---".
const TAB_LINE_RE = /^\s*[A-Ga-g](?:#|b)?\s*[|:]?[\s\-–—0-9|hpbrsxXo\/\\~^().*<>=:]*$/;

export function isChordToken(tok) {
  return CHORD_RE.test(tok);
}

export function isTimeToken(tok) {
  const m = TIME_RE.exec(tok);
  if (!m) return false;
  const den = Number(m[2]);
  return [1, 2, 4, 8, 16, 32].includes(den) && Number(m[1]) > 0;
}

function cleanTime(tok) {
  return tok.replace(/[()]/g, '');
}

export function isTabLine(line) {
  if (!TAB_LINE_RE.test(line)) return false;
  const dashes = (line.match(/[-–—]/g) || []).length;
  return dashes >= 4;
}

// True when every token on the line is a chord or chord-line decoration and
// at least one is a chord, a time signature or a bar repeat sign.
export function isChordLine(line) {
  const tokens = line.replace(COUNTED_END_RE, ' ').replace(/:?\|+:?/g, ' ').split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  let musical = 0;
  for (const t of tokens) {
    if (isChordToken(t) || isTimeToken(t) || t === '%') musical++;
    else if (!CHORD_LINE_EXTRA.test(t)) return false;
  }
  return musical > 0;
}

export function sectionLabel(line) {
  const t = line.trim();
  let m = /^\[([^\]]+)\]$/.exec(t);
  if (m && (!isChordToken(m[1]) || SECTION_LETTER.test(m[1]))) return m[1].trim();
  m = /^(.+):$/.exec(t);
  if (m && SECTION_LETTER.test(m[1])) return m[1];
  if (/^(section|part)\s+[A-H]\s*:?$/i.test(t)) return t.replace(/\s*:$/, '');
  m = SECTION_WORDS.exec(t);
  if (m) return t.replace(/:\s*$/, '');
  return null;
}

export function metaLine(line) {
  const m = /^\s*([a-z][a-z ]{0,15}?)\s*:\s*(.+?)\s*$/i.exec(line);
  if (!m) return null;
  const key = META_KEYS[m[1].toLowerCase()];
  return key ? { key, value: m[2] } : null;
}

export function directive(line) {
  const m = /^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/i.exec(line);
  if (!m) return null;
  return { name: m[1].toLowerCase(), value: (m[2] || '').trim() };
}

/** The strumming pattern on a "{strum: ...}" line, or null. */
export function strumLine(line) {
  const d = directive(line);
  return d && (d.name === 'strum' || d.name === 'strumming') ? parseStrum(d.value) : null;
}

// Chords on a line, with their column.
function chordTokens(line, offset = 0) {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) {
    const tok = m[0];
    if (isChordToken(tok) || tok === '%') {
      out.push({ name: tok.replace(/^\((.*)\)$/, '$1'), pos: m.index + offset });
    }
  }
  return out;
}

// Splits a line on "|" into cells, keeping each cell's start column and
// repeat signs ("|:" and ":|") with their count (":| x4").
export function splitBars(line) {
  const cells = [];
  let start = 0;
  let repeatStart = false;
  let i = 0;
  const push = (end, repeatEnd) => {
    let text = line.slice(start, end);
    let s = start;
    if (repeatStart && text.startsWith(':')) { text = text.slice(1); s++; }
    if (repeatEnd) text = text.replace(/:$/, '');
    cells.push({ text, start: s, repeatStart, repeatEnd });
  };
  while (i < line.length) {
    if (line[i] === '|') {
      const repeatEnd = i > 0 && line[i - 1] === ':';
      push(i, repeatEnd);
      while (line[i] === '|') i++;
      const count = repeatEnd && COUNT_RE.exec(line.slice(i));
      if (count) {
        cells[cells.length - 1].repeatCount = Number(count[1] || count[2]);
        // Blank it out, so everything after it keeps its column.
        const end = i + count[0].length;
        line = line.slice(0, i) + ' '.repeat(count[0].length) + line.slice(end);
        // In ":| x4 |: G" the second sign closes the same bar.
        const sign = /^\s*\|+/.exec(line.slice(end));
        if (sign) i = end + sign[0].length;
      }
      repeatStart = line[i] === ':';
      start = i;
    } else {
      i++;
    }
  }
  push(line.length, false);
  // Drop the empty edges of lines that start or end with "|".
  if (cells.length && !cells[0].text.trim() && !cells[0].repeatEnd) cells.shift();
  if (cells.length && !cells[cells.length - 1].text.trim()) {
    const last = cells.pop();
    if (last.repeatStart && cells.length) cells[cells.length - 1].repeatAfter = true;
  }
  return cells;
}

// With ":| x4 |" on one line, the other line often has a blank padded to the
// same width (":|    |"). That blank is not a bar.
function dropCountPadding(cells, counted) {
  for (let i = 0; i + 1 < cells.length && cells.length > counted.length; i++) {
    if (counted[i]?.repeatCount && !cells[i].repeatCount && !cells[i + 1].text.trim()) cells.splice(i + 1, 1);
  }
}

function leading(text) {
  return text.length - text.trimStart().length;
}

// Builds bars from a chord line and/or a lyric line, at least one of which
// contains "|".
function buildBars(chordLine, lyricLine, state) {
  const chordHasBars = chordLine != null && chordLine.includes('|');
  const lyricHasBars = lyricLine != null && lyricLine.includes('|');
  let cells = [];

  if (chordHasBars) {
    const cc = splitBars(chordLine);
    let lc = null; // [{text, start}] lyric cells with absolute start columns
    if (lyricHasBars) {
      lc = splitBars(lyricLine);
      dropCountPadding(lc, cc);
      dropCountPadding(cc, lc);
    } else if (lyricLine != null) {
      // Cut the lyric line at the chord line's bar columns, moved back to
      // the start of a word so words are not split.
      const cuts = cc.map((c, idx) => {
        if (idx === 0) return 0;
        let p = Math.min(c.start - 1, lyricLine.length);
        while (p > 0 && p < lyricLine.length && /\S/.test(lyricLine[p]) && /\S/.test(lyricLine[p - 1])) p--;
        return p;
      });
      lc = cuts.map((p, idx) => ({
        text: lyricLine.slice(p, idx + 1 < cuts.length ? cuts[idx + 1] : undefined),
        start: p,
        absolute: true,
      }));
    }
    const n = Math.max(cc.length, lc ? lc.length : 0);
    for (let idx = 0; idx < n; idx++) {
      const c = cc[idx] || { text: '', start: 0 };
      const l = lc ? lc[idx] || { text: '', start: 0 } : null;
      const lyric = l ? l.text.trim() : null;
      let chords;
      if (l && l.absolute) {
        // Same columns as the lyric line: keep the chord over its syllable.
        const lstart = l.start + leading(l.text);
        chords = chordTokens(c.text, c.start).map((ch) => ({ ...ch, pos: Math.max(0, ch.pos - lstart) }));
      } else {
        // Measure from the first chord, ignoring a leading time signature or ending.
        const first = /\S+/g;
        let shift = leading(c.text);
        let mm;
        while ((mm = first.exec(c.text))) {
          if (!isTimeToken(mm[0]) && !ENDING_RE.test(mm[0])) { shift = mm.index; break; }
        }
        chords = chordTokens(c.text).map((ch) => ({ ...ch, pos: Math.max(0, ch.pos - shift) }));
      }
      cells.push({
        rawChords: c.text,
        chords,
        lyric,
        repeatStart: !!c.repeatStart,
        repeatEnd: !!c.repeatEnd || !!c.repeatAfter,
        repeatCount: c.repeatCount || (c.repeatEnd && l?.repeatCount) || null,
      });
    }
  } else {
    // Only the lyric line has bars: hand each chord to the bar it sits over.
    const lc = splitBars(lyricLine);
    // A chord over the blank just before a "|" belongs to the next bar.
    const chords = (chordLine != null ? chordTokens(chordLine) : []).map((ch) => {
      const rest = lyricLine.slice(ch.pos);
      const m = /^\s*\|/.exec(rest);
      return m ? { ...ch, pos: ch.pos + m[0].length } : ch;
    });
    cells = lc.map((c, i) => {
      const end = i + 1 < lc.length ? lc[i + 1].start : Infinity;
      const from = i === 0 ? -Infinity : c.start - 1;
      const shift = leading(c.text);
      const textStart = c.start + shift;
      return {
        rawChords: chordLine != null ? chordLine.slice(Math.max(0, c.start), end === Infinity ? undefined : end) : '',
        chords: chords
          .filter((ch) => ch.pos >= from && ch.pos < end - 1)
          .map((ch) => ({ ...ch, pos: Math.max(0, ch.pos - textStart) })),
        lyric: c.text.trim(),
        repeatStart: !!c.repeatStart,
        repeatEnd: !!c.repeatEnd || !!c.repeatAfter,
        repeatCount: c.repeatCount || null,
      };
    });
  }

  return cells.map((cell) => {
    const bar = {
      chords: cell.chords,
      lyric: cell.lyric,
      time: null,
      repeatStart: cell.repeatStart,
      repeatEnd: cell.repeatEnd,
    };
    if (cell.repeatCount) bar.repeatCount = cell.repeatCount;
    const tokens = (cell.rawChords || '').split(/\s+/).filter(Boolean);
    const ending = tokens.find((t) => ENDING_RE.test(t));
    if (ending) bar.ending = parseInt(ending, 10);
    const timeTok = tokens.find((t) => isTimeToken(t));
    if (timeTok) {
      const t = cleanTime(timeTok);
      if (t !== state.time) {
        state.time = t;
        bar.time = t;
      }
    } else if (state.pendingTimeLabel) {
      bar.time = state.time;
    }
    state.pendingTimeLabel = false;
    return bar;
  });
}

function expandTabs(line, width = 4) {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const ch of line) {
    if (ch === '\t') out += ' '.repeat(width - (out.length % width));
    else out += ch;
  }
  return out;
}

/** Song text as lines: no BOM, \n line ends, tabs expanded, no trailing spaces. */
export function normalizeLines(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => expandTabs(l).replace(/\s+$/, ''));
}

/**
 * What each line of a song is, read the same way parseSong reads it. Used by
 * the editor. kinds[i] is one of: header, blank, section, chords, lyric, tab,
 * time, strum, directive. chordFor maps a lyric line to the chord line above it.
 */
export function classifyLines(text) {
  const lines = normalizeLines(text);
  const kinds = new Array(lines.length).fill('lyric');
  const chordFor = new Map();
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const d = directive(l);
    if (!l.trim() || metaLine(l) || (d && META_KEYS[d.name] && d.value)) { kinds[i++] = 'header'; continue; }
    if (strumLine(l)) { kinds[i++] = 'strum'; continue; }
    break;
  }
  let inTab = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const d = directive(line);
    if (d && ['start_of_tab', 'sot', 'end_of_tab', 'eot'].includes(d.name)) {
      inTab = d.name === 'start_of_tab' || d.name === 'sot';
      kinds[i] = 'tab';
      continue;
    }
    if (inTab || isTabLine(line)) { kinds[i] = 'tab'; continue; }
    if (!line.trim()) { kinds[i] = 'blank'; continue; }
    if (strumLine(line)) { kinds[i] = 'strum'; continue; }
    if (d) { kinds[i] = META_KEYS[d.name] === 'time' && isTimeToken(d.value) ? 'time' : 'directive'; continue; }
    const m = metaLine(line);
    if (m && m.key === 'time' && isTimeToken(m.value)) { kinds[i] = 'time'; continue; }
    if (sectionLabel(line)) { kinds[i] = 'section'; continue; }
    if (isChordLine(line)) {
      const tokens = line.split(/\s+/).filter(Boolean);
      const next = lines[i + 1];
      const nextIsLyric =
        next != null && next.trim() && !isChordLine(next) && !isTabLine(next) &&
        !sectionLabel(next) && !directive(next) && !(metaLine(next)?.key === 'time');
      if (!line.includes('|') && !(nextIsLyric && next.includes('|')) && tokens.length === 1 && isTimeToken(tokens[0])) { kinds[i] = 'time'; continue; }
      kinds[i] = 'chords';
      if (nextIsLyric) { kinds[i + 1] = 'lyric'; chordFor.set(i + 1, i); i++; }
      continue;
    }
    kinds[i] = 'lyric';
  }
  return { lines, kinds, chordFor };
}

/**
 * Parses song text.
 * @param {string} text
 * @returns {{meta: Record<string,string>, items: object[], strums: object[], hasBars: boolean, hasChords: boolean}}
 */
export function parseSong(text) {
  const lines = normalizeLines(text);

  const meta = {};
  const items = [];
  const strums = [];
  let i = 0;

  // Header: "Key: value" lines (and blank lines) at the very top.
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const m = metaLine(l);
    const d = directive(l);
    if (m) { meta[m.key] = m.value; i++; continue; }
    if (d && META_KEYS[d.name] && d.value) { meta[META_KEYS[d.name]] = d.value; i++; continue; }
    const strum = strumLine(l);
    if (strum) { strums.push(strum); i++; continue; }
    break;
  }

  const state = { time: meta.time && isTimeToken(meta.time) ? cleanTime(meta.time) : null, pendingTimeLabel: false };
  let inTab = false;
  let tabLines = [];
  let hasBars = false;
  let hasChords = false;

  const flushTab = () => {
    if (tabLines.length) items.push({ type: 'tab', lines: tabLines });
    tabLines = [];
  };
  const setTime = (value) => {
    const t = cleanTime(value);
    if (t === state.time) return;
    state.time = t;
    state.pendingTimeLabel = true;
    items.push({ type: 'time', value: t });
  };

  for (; i < lines.length; i++) {
    const line = lines[i];
    const d = directive(line);

    // Explicit tab blocks: {start_of_tab} ... {end_of_tab}
    if (d && (d.name === 'start_of_tab' || d.name === 'sot')) { flushTab(); inTab = true; continue; }
    if (d && (d.name === 'end_of_tab' || d.name === 'eot')) { flushTab(); inTab = false; continue; }
    if (inTab) { tabLines.push(line); continue; }

    if (isTabLine(line)) { tabLines.push(line); continue; }
    flushTab();

    if (!line.trim()) { items.push({ type: 'blank' }); continue; }

    if (d) {
      const strum = strumLine(line);
      if (strum) { strums.push(strum); continue; }
      if (META_KEYS[d.name] === 'time' && isTimeToken(d.value)) { setTime(d.value); continue; }
      if (META_KEYS[d.name]) { if (!meta[META_KEYS[d.name]]) meta[META_KEYS[d.name]] = d.value; continue; }
      if (['c', 'comment', 'ci', 'comment_italic'].includes(d.name)) { items.push({ type: 'comment', text: d.value }); continue; }
      if (['soc', 'start_of_chorus'].includes(d.name)) { items.push({ type: 'section', label: d.value || 'Chorus' }); continue; }
      if (['sov', 'start_of_verse'].includes(d.name)) { items.push({ type: 'section', label: d.value || 'Verse' }); continue; }
      if (['sob', 'start_of_bridge'].includes(d.name)) { items.push({ type: 'section', label: d.value || 'Bridge' }); continue; }
      continue; // unknown or end_of_* directives are ignored
    }

    const m = metaLine(line);
    if (m && m.key === 'time' && isTimeToken(m.value)) { setTime(m.value); continue; }

    const label = sectionLabel(line);
    if (label) { items.push({ type: 'section', label }); continue; }

    if (isChordLine(line)) {
      hasChords = true;
      // Time signatures written alone on a chord line, e.g. "3/4".
      const next = lines[i + 1];
      const nextIsLyric =
        next != null && next.trim() && !isChordLine(next) && !isTabLine(next) &&
        !sectionLabel(next) && !directive(next) && !(metaLine(next)?.key === 'time');
      if (line.includes('|') || (nextIsLyric && next.includes('|'))) {
        hasBars = true;
        items.push({ type: 'bars', bars: buildBars(line, nextIsLyric ? next : null, state), withLyrics: !!nextIsLyric });
        if (nextIsLyric) i++;
        continue;
      }
      const tokens = line.split(/\s+/).filter(Boolean);
      if (tokens.length === 1 && isTimeToken(tokens[0])) { setTime(tokens[0]); continue; }
      const chords = chordTokens(line);
      if (nextIsLyric) {
        items.push({ type: 'line', chords, lyric: next });
        i++;
      } else {
        items.push({ type: 'line', chords, lyric: '' });
      }
      continue;
    }

    if (line.includes('|')) {
      // Lyrics split into bars, no chords yet.
      hasBars = true;
      items.push({ type: 'bars', bars: buildBars(null, line, state), withLyrics: true });
      continue;
    }

    items.push({ type: 'line', chords: [], lyric: line });
  }
  flushTab();

  // Collapse runs of blank lines and trim them at the ends.
  const out = [];
  for (const it of items) {
    if (it.type === 'blank' && (!out.length || out[out.length - 1].type === 'blank')) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1].type === 'blank') out.pop();

  return { meta, items: out, strums, hasBars, hasChords };
}

// Title, artist, album and tags for the library, the first two falling back to the file name
// ("Artist - Title.txt" or "Title.txt").
export function songInfo(text, fileName = '') {
  const { meta } = parseSong(text);
  let title = meta.title || '';
  let artist = meta.artist || '';
  if (!title) {
    const base = fileName.replace(/\.[^.]+$/, '').trim();
    const parts = base.split(/\s+-\s+/);
    if (parts.length >= 2 && !artist) {
      artist = parts[0];
      title = parts.slice(1).join(' - ');
    } else {
      title = base || 'Untitled';
    }
  }
  return { title, artist, album: meta.album || '', tags: splitTags(meta.tags) };
}

// "rock, ballad; slow" -> ['rock', 'ballad', 'slow']
export function splitTags(value) {
  const out = [];
  for (const t of String(value || '').split(/[,;]/)) {
    const tag = t.trim().replace(/^#/, '').replace(/\s+/g, ' ');
    if (tag && !out.some((o) => o.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}
