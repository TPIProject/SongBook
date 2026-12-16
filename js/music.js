// Transposing chords. No DOM here, so it runs in Node for tests.

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// Keys that are written with flats.
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1]); // F Bb Eb Ab Db
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3]); // Dm Gm Cm Fm Bbm Ebm

const NOTE_RE = /^([A-G])(#|b|♯|♭)?/;

export function noteIndex(note) {
  const m = NOTE_RE.exec(note);
  if (!m) return null;
  let n = BASE[m[1]];
  if (m[2] === '#' || m[2] === '♯') n += 1;
  if (m[2] === 'b' || m[2] === '♭') n -= 1;
  return (n + 12) % 12;
}

function noteName(index, flats) {
  return (flats ? FLATS : SHARPS)[((index % 12) + 12) % 12];
}

// Root and minor flag of a key or chord name like "Am", "F#", "Bb minor".
function parseKey(key) {
  const s = String(key || '').trim();
  const root = noteIndex(s);
  if (root == null) return null;
  const rest = s.replace(NOTE_RE, '').trim().toLowerCase();
  const minor = /^(m(?!aj)|min|minor|-)/.test(rest);
  return { root, minor };
}

/** Whether a key (root index + minor) is written with flats. */
export function keyUsesFlats(root, minor) {
  return minor ? FLAT_MINOR.has(root) : FLAT_MAJOR.has(root);
}

/** Moves one chord name by a number of semitones, e.g. ("D/F#", 2) -> "E/G#". */
export function transposeChord(name, steps, flats = false) {
  if (!steps || !NOTE_RE.test(name)) return name;
  const shift = (note) => {
    const i = noteIndex(note);
    return i == null ? note : noteName(i + steps, flats);
  };
  const m = /^([A-G](?:#|b|♯|♭)?)(.*?)(?:\/([A-G](?:#|b|♯|♭)?))?$/.exec(name);
  if (!m) return name;
  return shift(m[1]) + m[2] + (m[3] ? '/' + shift(m[3]) : '');
}

/** The key after moving, in the same style ("Am" -> "Bm", "G" -> "A"). */
export function transposeKey(key, steps) {
  const k = parseKey(key);
  if (!k || !steps) return key;
  const root = (k.root + steps + 120) % 12;
  const flats = keyUsesFlats(root, k.minor);
  const m = /^([A-G](?:#|b|♯|♭)?)(.*)$/.exec(String(key).trim());
  return noteName(root, flats) + m[2];
}

// The first chord of the song, as a stand-in for the key.
function firstChord(items) {
  for (const it of items) {
    const list = it.type === 'line' ? it.chords : it.type === 'bars' ? it.bars.flatMap((b) => b.chords) : [];
    for (const c of list) if (NOTE_RE.test(c.name)) return c.name;
  }
  return null;
}

/**
 * Returns a copy of a parsed song with every chord moved by `steps`
 * semitones. Sharps or flats are chosen to suit the new key.
 */
export function transposeSong(parsed, steps) {
  steps = ((steps % 12) + 12) % 12;
  if (!steps) return parsed;
  const k = parseKey(parsed.meta.key) || parseKey(firstChord(parsed.items));
  const flats = k ? keyUsesFlats((k.root + steps) % 12, k.minor) : false;
  const tc = (c) => ({ ...c, name: transposeChord(c.name, steps, flats) });
  const items = parsed.items.map((it) => {
    if (it.type === 'line') return { ...it, chords: it.chords.map(tc) };
    if (it.type === 'bars') return { ...it, bars: it.bars.map((b) => ({ ...b, chords: b.chords.map(tc) })) };
    return it;
  });
  const meta = { ...parsed.meta };
  if (meta.key) meta.key = transposeKey(meta.key, steps);
  return { ...parsed, meta, items };
}

/** "+2", "−3" or "0" for showing a transpose amount (kept within ±6..11). */
export function stepsLabel(steps) {
  if (!steps) return '0';
  return (steps > 0 ? '+' : '−') + Math.abs(steps);
}

/** Keeps a transpose amount between -11 and +11. */
export function clampSteps(steps) {
  return Math.max(-11, Math.min(11, Math.round(steps) || 0));
}
