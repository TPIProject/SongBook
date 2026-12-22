// Strumming patterns. A pattern is one line in the song text:
//   {strum: Chorus | 102 bpm | D-DU -UDU D-DU -UDU}
// Name and tempo are optional. Every group in the last part is one beat, and
// its length says how the beat is divided (2 = eighths, 4 = sixteenths).
// No DOM here, so it is tested in Node.

export const DOWN = 'D';
export const UP = 'U';
export const MUTE = 'x';
export const REST = '-';

export const MAX_BEATS = 16;
export const MIN_BPM = 30;
export const MAX_BPM = 300;

/**
 * Reads what is inside {strum: ...}.
 * @returns {{name: string, bpm: number|null, beats: string[][]}|null} null when it is not a pattern
 */
export function parseStrum(value) {
  const parts = String(value ?? '').split('|').map((p) => p.trim()).filter(Boolean);
  const groups = (parts.pop() || '').split(/\s+/).filter(Boolean);
  if (!groups.length || !groups.every((g) => /^[DUX-]+$/i.test(g))) return null;
  const beats = groups.map((g) => [...g].map((c) => (/x/i.test(c) ? MUTE : c.toUpperCase())));
  let bpm = null;
  const names = [];
  for (const p of parts) {
    const m = /^(\d{1,3})\s*bpm$/i.exec(p);
    if (m) bpm = clampBpm(Number(m[1]));
    else names.push(p);
  }
  return { name: names.join(' '), bpm, beats };
}

/** The whole line for the song text. */
export function formatStrum({ name, bpm, beats }) {
  const parts = [];
  const clean = String(name || '').replace(/[|{}]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean) parts.push(clean);
  if (bpm) parts.push(clampBpm(bpm) + ' bpm');
  parts.push(beats.map((b) => b.join('')).join(' '));
  return '{strum: ' + parts.join(' | ') + '}';
}

export function clampBpm(n) {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(n)));
}

/** What is counted at each step of a beat, e.g. "1 e & a". */
export function countLabels(beatIndex, division) {
  const rest = { 2: ['&'], 3: ['&', 'a'], 4: ['e', '&', 'a'] }[division] || Array(division - 1).fill('');
  return [String(beatIndex + 1), ...rest];
}

/** The strum the hand makes naturally at a step: down, up, down, up. */
function naturalStroke(step) {
  return step % 2 ? UP : DOWN;
}

/** Tapping a step goes: natural stroke, the other one, muted, empty. */
export function nextStroke(stroke, step) {
  const first = naturalStroke(step);
  const order = [REST, first, first === DOWN ? UP : DOWN, MUTE];
  return order[(order.indexOf(stroke) + 1) % order.length];
}

/** Divides a beat differently; strokes that have no place there are dropped. */
export function divideBeat(beat, division) {
  const out = Array(division).fill(REST);
  beat.forEach((s, i) => {
    const at = (i * division) / beat.length;
    if (Number.isInteger(at)) out[at] = s;
  });
  return out;
}

/** An empty pattern that fits a time signature such as "3/4" or "6/8". */
export function emptyBeats(time) {
  const m = /^(\d+)\/(\d+)$/.exec(time || '');
  let count = m ? Number(m[1]) : 4;
  let division = 2;
  if (m && Number(m[2]) === 8 && count % 3 === 0) { count /= 3; division = 3; }
  count = Math.max(1, Math.min(MAX_BEATS, count));
  return Array.from({ length: count }, () => Array(division).fill(REST));
}
