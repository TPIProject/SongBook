import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../js/parser.js';
import { transposeChord, transposeKey, transposeSong, stepsLabel } from '../js/music.js';

test('transposes chords with their bass notes and extensions', () => {
  assert.equal(transposeChord('G', 2), 'A');
  assert.equal(transposeChord('D/F#', 2), 'E/G#');
  assert.equal(transposeChord('Am7', -2), 'Gm7');
  assert.equal(transposeChord('C#m7b5', 1), 'Dm7b5');
  assert.equal(transposeChord('Bb', 2, true), 'C');
  assert.equal(transposeChord('E', 1, true), 'F');
  assert.equal(transposeChord('E', 6, true), 'Bb');
  assert.equal(transposeChord('E', 6, false), 'A#');
  assert.equal(transposeChord('N.C.', 3), 'N.C.');
  assert.equal(transposeChord('%', 3), '%');
});

test('keys pick sharps or flats', () => {
  assert.equal(transposeKey('G', 3), 'Bb');
  assert.equal(transposeKey('G', -1), 'F#');
  assert.equal(transposeKey('Am', 1), 'Bbm');
  assert.equal(transposeKey('Am', 4), 'C#m');
  assert.equal(transposeKey('E minor', 5), 'A minor');
});

test('transposes a whole song, bars included', () => {
  const song = parseSong('Key: G\n\nG        D/F#\nWalking down the road\n| Em | C |');
  const t = transposeSong(song, 3);
  assert.equal(t.meta.key, 'Bb');
  assert.deepEqual(t.items[0].chords.map((c) => c.name), ['Bb', 'F/A']);
  assert.deepEqual(t.items[1].bars.map((b) => b.chords[0].name), ['Gm', 'Eb']);
  // The original is left as it was.
  assert.equal(song.items[0].chords[0].name, 'G');
  assert.equal(transposeSong(song, 12), song);
});

test('without a key line the first chord decides sharps or flats', () => {
  const t = transposeSong(parseSong('Dm   A7\nla la'), 5);
  assert.deepEqual(t.items[0].chords.map((c) => c.name), ['Gm', 'D7']);
  const u = transposeSong(parseSong('E   B7\nla la'), 1);
  assert.deepEqual(u.items[0].chords.map((c) => c.name), ['F', 'C7']);
});

test('step labels', () => {
  assert.equal(stepsLabel(0), '0');
  assert.equal(stepsLabel(2), '+2');
  assert.equal(stepsLabel(-3), '−3');
});
