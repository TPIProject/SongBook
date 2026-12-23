// Song editing on the text itself: the song stays a plain text file, and
// every change made by tapping is written back into it. No DOM here, so it
// is tested in Node.

import {
  parseSong, classifyLines, normalizeLines, metaLine, directive, strumLine, isChordToken, isTimeToken, BAR_SIGN,
} from './parser.js';
import { formatStrum } from './strum.js';

// ---------- Header fields ----------

export const FIELDS = [
  ['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['key', 'Key'], ['time', 'Time'], ['tempo', 'Tempo'], ['capo', 'Capo'],
];
const FIELD_KEYS = new Set(FIELDS.map(([k]) => k));

/**
 * Splits song text into the header fields the editor shows as boxes and the
 * rest (other header lines such as Tags or Tuning stay in the body).
 */
export function splitHeader(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const fields = {};
  const kept = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const m = metaLine(l);
    const d = directive(l);
    const key = m ? m.key : null;
    if (m) {
      if (FIELD_KEYS.has(key) && !(key in fields)) fields[key] = m.value;
      else kept.push(l);
      continue;
    }
    if (d && d.value && ['title', 't', 'artist', 'subtitle', 'st', 'a', 'album', 'key', 'time', 'tempo', 'bpm', 'capo'].includes(d.name)) {
      const k = { t: 'title', a: 'artist', subtitle: 'artist', st: 'artist', bpm: 'tempo' }[d.name] || d.name;
      if (!(k in fields)) fields[k] = d.value;
      continue;
    }
    if (strumLine(l) || (d && d.value && metaLine(d.name + ': ' + d.value))) { kept.push(l); continue; }
    break;
  }
  const rest = lines.slice(i);
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
  const body = [...kept, ...(kept.length && rest.length ? [''] : []), ...rest].join('\n');
  return { fields, body };
}

/** The opposite of splitHeader. */
export function joinHeader(fields, body) {
  const head = [];
  for (const [k, label] of FIELDS) {
    const v = String(fields[k] ?? '').trim();
    if (v) head.push(label + ': ' + v);
  }
  const b = String(body ?? '').replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '');
  if (!head.length) return b + (b ? '\n' : '');
  return head.join('\n') + '\n\n' + b + (b ? '\n' : '');
}

// ---------- Strumming patterns ----------

// Lines as written; only line ends are made the same.
const rawLines = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n');

/** Adds a strumming pattern: after the ones already there, else right after the header. */
export function addStrum(text, pattern) {
  const lines = rawLines(text);
  const { kinds } = classifyLines(text);
  let at = kinds.lastIndexOf('strum') + 1;
  if (!at) {
    for (let i = 0; kinds[i] === 'header'; i++) if (lines[i].trim()) at = i + 1;
  }
  // Keep a blank line between the pattern and the song.
  const gap = lines[at]?.trim() && kinds[at] !== 'header' ? [''] : [];
  lines.splice(at, 0, formatStrum(pattern), ...gap);
  return lines.join('\n');
}

/** Changes the pattern at `index` (as listed in parseSong().strums), or removes it when null. */
export function setStrum(text, index, pattern) {
  const lines = rawLines(text);
  const at = classifyLines(text).kinds.flatMap((k, i) => (k === 'strum' ? [i] : []))[index];
  if (at == null) return text;
  lines.splice(at, 1, ...(pattern ? [formatStrum(pattern)] : []));
  return lines.join('\n');
}

// ---------- Lines as tokens ----------

/** Tokens of a chord line with their columns. */
export function lineTokens(line) {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) out.push({ text: m[0], pos: m.index });
  return out;
}

function isChordTok(t) {
  return isChordToken(t) || t === '%';
}

/** Writes tokens back at their columns, moving one right only if it would touch the previous one. */
export function layoutTokens(tokens) {
  let out = '';
  for (const t of [...tokens].sort((a, b) => a.pos - b.pos)) {
    const p = Math.max(t.pos, out.length ? out.length + 1 : 0);
    out = out.padEnd(p) + t.text;
  }
  return out;
}

/**
 * Words of a lyric line and the gaps between them. A gap may hold a bar line.
 * @returns {{words: {text:string,start:number,end:number}[], gaps: {from:number,to:number,bar:boolean}[]}}
 *   gaps[i] lies between words[i] and words[i+1].
 */
export function lyricWords(lyric) {
  const words = [];
  const bars = [];
  const re = new RegExp(BAR_SIGN + '|[^\\s|]+', 'gi');
  let m;
  while ((m = re.exec(lyric))) {
    if (m[0].includes('|')) bars.push(m.index);
    else words.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  const gaps = [];
  for (let i = 0; i + 1 < words.length; i++) {
    const from = words[i].end;
    const to = words[i + 1].start;
    gaps.push({ from, to, bar: bars.some((b) => b >= from && b < to) });
  }
  return { words, gaps, edgeBars: bars.filter((b) => !gaps.some((g) => b >= g.from && b < g.to)) };
}

/**
 * Chords of a chord line handed to the words of the lyric line under it. A
 * chord over the space before a word belongs to that word.
 * @returns {{name:string,pos:number}[][]} one list per word, pos relative to the word
 */
export function chordsByWord(chordLine, words) {
  const out = words.map(() => []);
  if (!words.length || !chordLine) return out;
  for (const t of lineTokens(chordLine)) {
    if (!isChordTok(t.text)) continue;
    let w = words.findIndex((wd) => t.pos < wd.end);
    if (w < 0) w = words.length - 1;
    out[w].push({ name: t.text, pos: Math.max(0, t.pos - words[w].start) });
  }
  return out;
}

// ---------- Pairs: chord line + lyric line ----------

/**
 * Lines with bars written on the chord line (or on both lines) are rewritten
 * so the bars are in the lyric line and every chord sits over its column.
 * That form is the one the tap editor works on.
 */
export function canonicalPair(chordLine, lyricLine) {
  if (chordLine == null || !chordLine.includes('|')) return { chordLine, lyricLine };
  const parsed = parseSong(chordLine + '\n' + lyricLine);
  const item = parsed.items.find((it) => it.type === 'bars');
  if (!item || !item.withLyrics) return { chordLine, lyricLine };
  let lyric = '';
  const tokens = [];
  item.bars.forEach((bar, i) => {
    const prev = item.bars[i - 1];
    if (i === 0) {
      if (bar.repeatStart) lyric += '|: ';
    } else {
      lyric += (prev.repeatEnd ? ' :|' : ' |') + (prev.repeatCount ? ` x${prev.repeatCount} |` : '') + (bar.repeatStart ? ': ' : ' ');
    }
    // A time signature goes over blank room at the start of the bar.
    if (bar.time) { tokens.push({ text: bar.time, pos: lyric.length }); lyric += ' '.repeat(bar.time.length + 1); }
    if (bar.ending) { tokens.push({ text: bar.ending + '.', pos: lyric.length }); lyric += '   '; }
    const start = lyric.length;
    let text = bar.lyric || '';
    for (const c of bar.chords) tokens.push({ text: c.name, pos: start + c.pos });
    // An empty bar still needs room for its chords.
    const room = bar.chords.reduce((n, c) => n + c.name.length + 1, 0);
    if (text.length < room) text = text.padEnd(room);
    lyric += text;
  });
  const last = item.bars[item.bars.length - 1];
  if (last?.repeatEnd) lyric += ' :|' + (last.repeatCount ? ' x' + last.repeatCount : '');
  return { chordLine: layoutTokens(tokens), lyricLine: lyric.replace(/\s+$/, '') };
}

/**
 * The song as rows for the tap editor. Lyric rows come with their chord line
 * (already in the form canonicalPair gives).
 */
export function editRows(text) {
  const { lines, kinds, chordFor } = classifyLines(text);
  const pairedChord = new Set(chordFor.values());
  const rows = [];
  let n = lines.length;
  while (n && !lines[n - 1].trim()) n--;
  for (let i = 0; i < n; i++) {
    const kind = kinds[i];
    if (kind === 'header' || kind === 'strum') continue;
    if (kind === 'chords' && pairedChord.has(i)) continue;
    if (kind === 'lyric') {
      const ci = chordFor.has(i) ? chordFor.get(i) : null;
      const pair = canonicalPair(ci == null ? null : lines[ci], lines[i]);
      const { words, gaps } = lyricWords(pair.lyricLine);
      rows.push({
        kind, line: i, chordLine: ci, words, gaps,
        chords: chordsByWord(pair.chordLine, words),
        text: pair.lyricLine,
      });
      continue;
    }
    rows.push({ kind, line: i, text: lines[i] });
  }
  return rows;
}

// Prepares a lyric line for a change: normalised lines, its chord line (made
// if missing and wanted) and both in canonical form.
function openPair(text, lyricIdx, makeChordLine) {
  const { lines, chordFor } = classifyLines(text);
  let li = lyricIdx;
  let ci = chordFor.has(li) ? chordFor.get(li) : null;
  if (ci != null) {
    const pair = canonicalPair(lines[ci], lines[li]);
    lines[ci] = pair.chordLine;
    lines[li] = pair.lyricLine;
  } else if (makeChordLine) {
    lines.splice(li, 0, '');
    ci = li;
    li++;
  }
  return { lines, li, ci };
}

function closePair(lines, ci) {
  // A chord line left without chords would be read as lyrics: drop it.
  if (ci != null && !lineTokens(lines[ci]).some((t) => isChordTok(t.text) || isTimeToken(t.text))) lines.splice(ci, 1);
  return lines.join('\n').replace(/\n*$/, '\n');
}

/**
 * Puts a chord at a column of a lyric line (replacing one already there), or
 * removes it when name is empty. Makes the chord line when there is none.
 */
export function setChord(text, lyricIdx, col, name) {
  const { lines, ci } = openPair(text, lyricIdx, !!name);
  if (ci == null) return closePair(lines, ci);
  const tokens = lineTokens(lines[ci]).filter((t) => !(t.pos === col && isChordTok(t.text)));
  if (name) tokens.push({ text: name, pos: col });
  lines[ci] = layoutTokens(tokens);
  return closePair(lines, ci);
}

/** Adds a bar line in the gap after word `gapIndex`, or takes it away if there is one. */
export function toggleBar(text, lyricIdx, gapIndex) {
  const { lines, li, ci } = openPair(text, lyricIdx, false);
  const lyric = lines[li];
  const { gaps, words } = lyricWords(lyric);
  const gap = gaps[gapIndex];
  if (!gap) return closePair(lines, ci);
  const fill = gap.bar ? ' ' : ' | ';
  const delta = fill.length - (gap.to - gap.from);
  lines[li] = lyric.slice(0, gap.from) + fill + lyric.slice(gap.to);
  if (ci != null) {
    const next = words[gapIndex + 1].start;
    const tokens = lineTokens(lines[ci]).map((t) => {
      if (t.pos >= next) return { ...t, pos: t.pos + delta };
      if (t.pos >= gap.from) return { ...t, pos: next + delta }; // over the gap: goes with the next word
      return t;
    });
    lines[ci] = layoutTokens(tokens);
  }
  return closePair(lines, ci);
}

/** Removes every bar line from a lyric line. */
export function clearBars(text, lyricIdx) {
  let out = normalizeLines(text).join('\n');
  for (;;) {
    const row = editRows(out).find((r) => r.line === lyricIdx);
    if (!row) return out;
    const g = row.gaps.findIndex((x) => x.bar);
    if (g < 0) return out;
    out = toggleBar(out, row.line, g);
  }
}

/**
 * Sets the time signature from a line on (adds a "{time: 3/4}" line above it
 * and its chord line), or changes or removes the one right above.
 */
export function setTimeBefore(text, lineIdx, value) {
  const { lines, kinds, chordFor } = classifyLines(text);
  let at = chordFor.has(lineIdx) ? chordFor.get(lineIdx) : lineIdx;
  // A section label above stays above the time change.
  const above = at - 1;
  if (above >= 0 && kinds[above] === 'time') {
    if (value) lines[above] = '{time: ' + value + '}';
    else lines.splice(above, 1);
  } else if (value) {
    lines.splice(at, 0, '{time: ' + value + '}');
  }
  return lines.join('\n').replace(/\n*$/, '\n');
}

/** Changes or removes a time change line. */
export function setTimeLine(text, lineIdx, value) {
  const lines = normalizeLines(text);
  if (value) lines[lineIdx] = '{time: ' + value + '}';
  else lines.splice(lineIdx, 1);
  return lines.join('\n').replace(/\n*$/, '\n');
}

/** Time signature written on a time change line. */
export function timeOf(line) {
  const d = directive(line);
  if (d && d.value) return d.value.replace(/[()]/g, '');
  const m = metaLine(line);
  if (m) return m.value.replace(/[()]/g, '');
  return line.trim().replace(/[()]/g, '');
}

/** Chords used in a song, most used first (for quick picking). */
export function usedChords(text) {
  const count = new Map();
  const { lines, kinds } = classifyLines(text);
  lines.forEach((l, i) => {
    if (kinds[i] !== 'chords') return;
    for (const t of lineTokens(l.replace(/:?\|+:?/g, ' '))) {
      const name = t.text.replace(/^\((.*)\)$/, '$1');
      if (isChordToken(name)) count.set(name, (count.get(name) || 0) + 1);
    }
  });
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

export { isChordToken, isTimeToken };
