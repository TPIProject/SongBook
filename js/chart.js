// The chords-only chart: a song's sections with nothing but their bars and
// chords. No DOM here, so it runs in Node for tests.

import { isTimeToken } from './parser.js';

export const CHART_COLUMNS = 4;

// "Verse 2 (soft):" -> "verse", so a later verse can borrow the first one's chords.
const baseLabel = (label) => label.toLowerCase().replace(/\(.*?\)/g, '').replace(/[\s\d:.]+$/, '').trim();

const playable = (c) => c.name !== '%';

/** Whether a song has labelled sections with chords in at least one of them. */
export function hasChart(parsed) {
  let inSection = false;
  for (const it of parsed.items) {
    if (it.type === 'section') inSection = true;
    else if (inSection && it.type === 'line' && it.chords.some(playable)) return true;
    else if (inSection && it.type === 'bars' && it.bars.some((b) => b.chords.some(playable))) return true;
  }
  return false;
}

/**
 * @param {ReturnType<import('./parser.js').parseSong>} parsed
 * @returns {{sections: {label: string, sameAs: string|null, bars: object[]}[], guessed: boolean}}
 *   Bars are {chords: string[], time, repeatStart, repeatEnd, repeatCount, ending, column}.
 *   `sameAs` names the earlier section the chords were taken from, for a
 *   section written without any. `guessed` is true when some chords had no bar
 *   lines and were given a bar each.
 */
export function buildChart(parsed) {
  let meter = isTimeToken(parsed.meta.time || '') ? parsed.meta.time.replace(/[()]/g, '') : null;
  let guessed = false;
  let section = { label: '', sameAs: null, bars: [] };
  const all = [section];

  for (const it of parsed.items) {
    if (it.type === 'section') {
      section = { label: it.label, sameAs: null, bars: [] };
      all.push(section);
    } else if (it.type === 'time') {
      meter = it.value;
    } else if (it.type === 'line') {
      for (const c of it.chords) {
        guessed = true;
        section.bars.push({ chords: [c.name], meter, repeatStart: false, repeatEnd: false, ending: null });
      }
    } else if (it.type === 'bars') {
      for (const b of it.bars) {
        if (b.time) meter = b.time;
        section.bars.push({
          chords: b.chords.map((c) => c.name),
          meter,
          repeatStart: b.repeatStart,
          repeatEnd: b.repeatEnd,
          repeatCount: b.repeatCount || null,
          ending: b.ending || null,
        });
      }
    }
  }

  // Lyrics split into bars without a single chord count as no chords.
  for (const s of all) if (!s.bars.some((b) => b.chords.length)) s.bars = [];

  const written = [];
  for (const s of all) {
    if (s.bars.length) { written.push(s); continue; }
    if (!s.label) continue;
    const from =
      written.find((w) => w.label.toLowerCase() === s.label.toLowerCase()) ||
      written.find((w) => w.label && baseLabel(w.label) === baseLabel(s.label));
    if (from) Object.assign(s, { sameAs: from.label, bars: from.bars });
  }

  // The time signature is shown where it changes, in the order of the chart.
  let shown = null;
  const sections = all.filter((s) => s.label || s.bars.length).map((s) => {
    let next = 0;
    let firstEnding = null;
    const bars = s.bars.map(({ meter: m, ...bar }) => {
      const time = m && m !== shown ? m : null;
      if (m) shown = m;
      let column = next;
      if (bar.ending === 1) firstEnding = column;
      // The second ending goes under the first one.
      else if (bar.ending && firstEnding != null) column = firstEnding;
      next = (column + 1) % CHART_COLUMNS;
      return { ...bar, time, column };
    });
    return { label: s.label, sameAs: s.sameAs, bars };
  });
  return { sections, guessed };
}

/** "F#m7/C#" -> its parts, so the root can be drawn large and the rest small. */
export function chordParts(name) {
  const m = /^([A-G])(#|b|♯|♭)?(.*?)(?:\/([A-G](?:#|b|♯|♭)?))?$/.exec(name);
  if (!m) return { root: name, accidental: '', kind: '', bass: '' };
  const pretty = (s) => s.replace(/#/g, '♯').replace(/b(?=\d|$)/g, '♭');
  return { root: m[1], accidental: pretty(m[2] || ''), kind: pretty(m[3]), bass: pretty(m[4] || '') };
}
