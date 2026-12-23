// Chord finder: what notes a chord has, guitar fingerings and piano keys.
// No DOM here, so it runs in Node for tests.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// Degree -> semitones above the root.
const DEGREE = {
  '1': 0, 'b2': 1, 'b9': 1, '2': 2, '9': 2, '#9': 3, 'b3': 3, '3': 4, '4': 5, '11': 5,
  '#11': 6, 'b5': 6, '5': 7, '#5': 8, 'b13': 8, '6': 9, '13': 9, 'bb7': 9, 'b7': 10, '7': 11,
};

/**
 * Chord kinds. `opt` are degrees that may be left out on guitar.
 * The order here is the order of the picker in the app.
 */
export const QUALITIES = [
  { id: '', label: 'major', degrees: ['1', '3', '5'] },
  { id: 'm', label: 'minor', degrees: ['1', 'b3', '5'] },
  { id: '7', label: '7', degrees: ['1', '3', '5', 'b7'], opt: ['5'] },
  { id: 'maj7', label: 'maj7', degrees: ['1', '3', '5', '7'], opt: ['5'] },
  { id: 'm7', label: 'm7', degrees: ['1', 'b3', '5', 'b7'], opt: ['5'] },
  { id: 'sus2', label: 'sus2', degrees: ['1', '2', '5'] },
  { id: 'sus4', label: 'sus4', degrees: ['1', '4', '5'] },
  { id: '7sus4', label: '7sus4', degrees: ['1', '4', '5', 'b7'], opt: ['5'] },
  { id: 'add9', label: 'add9', degrees: ['1', '3', '5', '9'], opt: ['5'] },
  { id: 'madd9', label: 'm(add9)', degrees: ['1', 'b3', '5', '9'], opt: ['5'] },
  { id: '6', label: '6', degrees: ['1', '3', '5', '6'], opt: ['5'] },
  { id: 'm6', label: 'm6', degrees: ['1', 'b3', '5', '6'], opt: ['5'] },
  { id: '6/9', label: '6/9', degrees: ['1', '3', '5', '6', '9'], opt: ['5'] },
  { id: '9', label: '9', degrees: ['1', '3', '5', 'b7', '9'], opt: ['5'] },
  { id: 'maj9', label: 'maj9', degrees: ['1', '3', '5', '7', '9'], opt: ['5'] },
  { id: 'm9', label: 'm9', degrees: ['1', 'b3', '5', 'b7', '9'], opt: ['5'] },
  { id: '11', label: '11', degrees: ['1', '3', '5', 'b7', '9', '11'], opt: ['3', '5', '9'] },
  { id: 'm11', label: 'm11', degrees: ['1', 'b3', '5', 'b7', '9', '11'], opt: ['5', '9'] },
  { id: '13', label: '13', degrees: ['1', '3', '5', 'b7', '9', '13'], opt: ['5', '9'] },
  { id: 'dim', label: 'dim', degrees: ['1', 'b3', 'b5'] },
  { id: 'dim7', label: 'dim7', degrees: ['1', 'b3', 'b5', 'bb7'] },
  { id: 'm7b5', label: 'm7♭5', degrees: ['1', 'b3', 'b5', 'b7'] },
  { id: 'aug', label: 'aug', degrees: ['1', '3', '#5'] },
  { id: '7#5', label: '7♯5', degrees: ['1', '3', '#5', 'b7'] },
  { id: '7b5', label: '7♭5', degrees: ['1', '3', 'b5', 'b7'] },
  { id: '7b9', label: '7♭9', degrees: ['1', '3', '5', 'b7', 'b9'], opt: ['5'] },
  { id: '7#9', label: '7♯9', degrees: ['1', '3', '5', 'b7', '#9'], opt: ['5'] },
  { id: 'mMaj7', label: 'm(maj7)', degrees: ['1', 'b3', '5', '7'], opt: ['5'] },
  { id: '5', label: '5 (power)', degrees: ['1', '5'] },
];
const BY_ID = new Map(QUALITIES.map((q) => [q.id, q]));

// Other ways people write the same chords.
const ALIASES = {
  M: '', maj: '', major: '', min: 'm', mi: 'm', '-': 'm', minor: 'm',
  dom7: '7', M7: 'maj7', Maj7: 'maj7', ma7: 'maj7', j7: 'maj7', 'Δ': 'maj7', 'Δ7': 'maj7', maj7: 'maj7',
  min7: 'm7', mi7: 'm7', '-7': 'm7',
  sus: 'sus4', '4': 'sus4', '2': 'sus2', '7sus': '7sus4', 'sus47': '7sus4', '7sus4': '7sus4',
  add2: 'add9', '2add': 'add9', madd2: 'madd9', 'm(add9)': 'madd9', minadd9: 'madd9',
  '69': '6/9', '6add9': '6/9', M6: '6', min6: 'm6', '-6': 'm6',
  M9: 'maj9', Maj9: 'maj9', min9: 'm9', '-9': 'm9', min11: 'm11', '-11': 'm11',
  o: 'dim', '°': 'dim', o7: 'dim7', '°7': 'dim7', ø: 'm7b5', ø7: 'm7b5', 'm7-5': 'm7b5', min7b5: 'm7b5', '-7b5': 'm7b5',
  '+': 'aug', '+5': 'aug', '#5': 'aug', '7+': '7#5', '+7': '7#5', aug7: '7#5', '7+5': '7#5', '7-5': '7b5',
  '7-9': '7b9', '7+9': '7#9', mM7: 'mMaj7', mmaj7: 'mMaj7', minmaj7: 'mMaj7', 'm(maj7)': 'mMaj7', '-maj7': 'mMaj7', '-Δ7': 'mMaj7', 'mΔ7': 'mMaj7',
};

function normAccidentals(s) {
  return s.replace(/♯/g, '#').replace(/♭/g, 'b');
}

// "Bb" -> { name: 'Bb', pc: 10, letter: 1-based index }
function parseNote(s) {
  const m = /^([A-Ga-g])(#|b)?/.exec(s);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const acc = m[2] || '';
  const pc = (NATURAL[letter] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0) + 12) % 12;
  return { name: letter + acc, pc, letter: LETTERS.indexOf(letter), len: m[0].length };
}

function qualityFor(suffix) {
  const s = suffix.replace(/\s+/g, '');
  for (const cand of [s, s.replace(/[()]/g, '')]) {
    if (BY_ID.has(cand)) return BY_ID.get(cand);
    if (cand in ALIASES) return BY_ID.get(ALIASES[cand]);
    const lower = cand.toLowerCase();
    // Lower case is safe only where M/m doesn't matter.
    if (!/M/.test(cand) && BY_ID.has(lower)) return BY_ID.get(lower);
  }
  return null;
}

// Spells a degree above a root with the right letter, e.g. b7 over C -> Bb.
function spell(root, degree) {
  const num = Number(degree.replace(/[#b]/g, ''));
  const letter = LETTERS[(root.letter + num - 1) % 7];
  const pc = (root.pc + DEGREE[degree]) % 12;
  let diff = ((pc - NATURAL[letter] + 18) % 12) - 6; // -6..5
  const acc = diff > 0 ? '#'.repeat(diff) : 'b'.repeat(-diff);
  if (Math.abs(diff) > 1) {
    // Double sharps and flats are written as the plain note (F## -> G).
    return ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][pc];
  }
  return letter + acc;
}

/**
 * Reads a chord name like "F#m7", "Bbmaj7/D" or "Asus4".
 * @returns {{name, root, quality, bass, notes: string[], degrees: string[], pcs: number[], bassPc: number, required: number[]} | null}
 */
export function parseChord(name) {
  const s = normAccidentals(String(name || '').trim());
  const root = parseNote(s);
  if (!root || !/^[A-G]/.test(s)) return null;
  let rest = s.slice(root.len);
  let bass = null;
  const slash = /\/([A-Ga-g](?:#|b)?)$/.exec(rest);
  if (slash && rest !== '6/9') {
    bass = parseNote(slash[1]);
    rest = rest.slice(0, slash.index);
  }
  const q = qualityFor(rest);
  if (!q) return null;
  const notes = q.degrees.map((d) => spell(root, d) || '?');
  const pcs = q.degrees.map((d) => (root.pc + DEGREE[d]) % 12);
  const opt = new Set((q.opt || []).map((d) => (root.pc + DEGREE[d]) % 12));
  const required = pcs.filter((p) => !opt.has(p));
  if (bass && !pcs.includes(bass.pc)) {
    pcs.push(bass.pc);
    notes.push(bass.name);
  }
  if (bass) required.push(bass.pc);
  return {
    name: root.name + q.id + (bass ? '/' + bass.name : ''),
    root: root.name,
    rootPc: root.pc,
    quality: q,
    bass: bass ? bass.name : null,
    bassPc: bass ? bass.pc : root.pc,
    degrees: q.degrees,
    notes,
    pcs: [...new Set(pcs)],
    required: [...new Set(required)],
  };
}

// ---------- Guitar ----------

/** Standard tuning, low E to high E, as MIDI numbers. */
export const TUNING = [40, 45, 50, 55, 59, 64];

/**
 * Playable shapes for a chord in standard tuning, low to high up the neck.
 * Each shape: { frets: [6 x (-1 muted | 0 open | n)], baseFret, barre: {fret, from, to} | null, fingers }.
 */
export function guitarShapes(chord, max = 8) {
  if (!chord) return [];
  const tones = new Set(chord.pcs);
  const minStrings = chord.pcs.length <= 2 ? 2 : 4;
  const found = new Map();

  for (let start = 1; start <= 12; start++) {
    const options = TUNING.map((open) => {
      const o = [-1];
      if (start <= 3 && tones.has(open % 12)) o.push(0);
      for (let f = start; f <= start + 3; f++) if (tones.has((open + f) % 12)) o.push(f);
      return o;
    });
    const frets = [];
    const walk = (i) => {
      if (i === 6) {
        const shape = check(frets, chord, minStrings);
        if (shape) {
          const key = frets.join(',');
          if (!found.has(key)) found.set(key, shape);
        }
        return;
      }
      for (const f of options[i]) {
        frets[i] = f;
        walk(i + 1);
      }
    };
    walk(0);
  }

  // Best shape for each place on the neck first, then a second one if room.
  const all = [...found.values()].sort((a, b) => b.score - a.score);
  const picked = [];
  const perPos = new Map();
  for (const round of [1, 2]) {
    for (const s of all) {
      if (picked.length >= max) break;
      if (picked.includes(s)) continue;
      const n = perPos.get(s.position) || 0;
      if (n >= round) continue;
      // Skip shapes much worse than the best one.
      if (s.score < all[0].score - 12) continue;
      perPos.set(s.position, n + 1);
      picked.push(s);
    }
  }
  return picked.sort((a, b) => a.position - b.position || b.score - a.score);
}

function check(frets, chord, minStrings) {
  const playing = [];
  frets.forEach((f, i) => { if (f >= 0) playing.push(i); });
  if (playing.length < minStrings) return null;
  const first = playing[0];
  const last = playing[playing.length - 1];
  // No muted strings in the middle.
  if (last - first + 1 !== playing.length) return null;
  // The lowest note is the root (or the bass note after the slash).
  if ((TUNING[first] + frets[first]) % 12 !== chord.bassPc) return null;
  const sounding = new Set(playing.map((i) => (TUNING[i] + frets[i]) % 12));
  for (const p of chord.required) if (!sounding.has(p)) return null;

  const fretted = playing.filter((i) => frets[i] > 0);
  const opens = playing.length - fretted.length;
  let fingers = fretted.length;
  let barre = null;
  if (fretted.length) {
    const lo = Math.min(...fretted.map((i) => frets[i]));
    const hi = Math.max(...fretted.map((i) => frets[i]));
    if (hi - lo > 3) return null;
    const atLo = fretted.filter((i) => frets[i] === lo);
    if (atLo.length >= 2) {
      const from = atLo[0];
      const to = atLo[atLo.length - 1];
      let ok = true;
      for (let i = from; i <= to; i++) if (frets[i] < lo) ok = false;
      if (ok) {
        barre = { fret: lo, from, to };
        fingers = 1 + fretted.filter((i) => frets[i] > lo).length;
      }
    }
    if (fingers > 4) return null;
    // A barre is only needed when more than 4 fingers would be used otherwise.
    if (barre && fretted.length <= 4) { barre = null; fingers = fretted.length; }
    if (!barre && fretted.length > 4) return null;
  }

  const lo = fretted.length ? Math.min(...fretted.map((i) => frets[i])) : 0;
  const hi = fretted.length ? Math.max(...fretted.map((i) => frets[i])) : 0;
  // Open strings only next to shapes near the nut.
  if (opens && hi > 4) return null;
  const position = opens && lo <= 3 ? 0 : lo;
  let score = playing.length * 2.2 - fingers * 0.8 - (hi - lo) * 0.6 - position * 0.35;
  if (opens && position === 0) score += opens * 0.8;
  if (frets[5] < 0) score -= 1.5; // high E muted
  if (sounding.size < chord.pcs.length) score -= 1.5 * (chord.pcs.length - sounding.size);
  if (barre && opens) score -= 3; // barre with open strings is awkward
  const baseFret = hi <= 4 ? 1 : lo;
  return { frets: [...frets], baseFret, barre, fingers, position, score };
}

/** The six notes of a shape as MIDI numbers (muted strings left out). */
export function shapeMidi(frets) {
  return frets.map((f, i) => (f < 0 ? null : TUNING[i] + f)).filter((n) => n != null);
}

// ---------- Piano ----------

/**
 * Piano keys for a chord as MIDI numbers, close together around middle C.
 * inversion 0 = root on the bottom, 1 = first inversion, ...
 * A slash chord gets its bass note an octave lower.
 */
export function pianoNotes(chord, inversion = 0) {
  if (!chord) return [];
  const q = chord.quality.degrees.map((d) => (chord.rootPc + DEGREE[d]) % 12);
  const tones = [...new Set(q)];
  const n = ((inversion % tones.length) + tones.length) % tones.length;
  const order = tones.slice(n).concat(tones.slice(0, n));
  let midi = 60 + order[0];
  if (midi > 65) midi -= 12;
  const out = [midi];
  for (const pc of order.slice(1)) {
    let m = out[out.length - 1] + 1;
    while (m % 12 !== pc) m++;
    out.push(m);
  }
  if (chord.bass) {
    let b = out[0] - 1;
    while (b % 12 !== chord.bassPc) b--;
    if (out[0] - b < 5) b -= 12;
    out.unshift(b);
  }
  return out;
}

/** How many different inversions a chord has on piano. */
export function inversionCount(chord) {
  return chord ? new Set(chord.quality.degrees.map((d) => DEGREE[d])).size : 0;
}

/** Note name for a MIDI number, using the chord's own spelling where possible. */
export function midiName(midi, chord) {
  const pc = midi % 12;
  if (chord) {
    const i = chord.notes.findIndex((n) => parseNote(n) && parseNote(n).pc === pc);
    if (i >= 0) return chord.notes[i];
  }
  return ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][pc];
}

export const ROOTS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
