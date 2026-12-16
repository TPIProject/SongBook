import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, guitarShapes, pianoNotes, inversionCount } from '../js/chords.js';

const shapes = (n) => guitarShapes(parseChord(n)).map((s) => s.frets.map((f) => (f < 0 ? 'x' : f)).join(''));

test('reads chord names and spells their notes', () => {
  assert.deepEqual(parseChord('C7').notes, ['C', 'E', 'G', 'Bb']);
  assert.deepEqual(parseChord('F#m7').notes, ['F#', 'A', 'C#', 'E']);
  assert.deepEqual(parseChord('Dbmaj7').notes, ['Db', 'F', 'Ab', 'C']);
  assert.deepEqual(parseChord('B♭').notes, ['Bb', 'D', 'F']);
  assert.equal(parseChord('Am(add9)').name, 'Amadd9');
  assert.equal(parseChord('CM7').name, 'Cmaj7');
  assert.equal(parseChord('Cm7').name, 'Cm7');
  assert.equal(parseChord('Bø').name, 'Bm7b5');
  assert.equal(parseChord('G6/9').name, 'G6/9');
  const slash = parseChord('D/F#');
  assert.equal(slash.bass, 'F#');
  assert.equal(slash.bassPc, 6);
  assert.equal(parseChord('H'), null);
  assert.equal(parseChord('Cxyz'), null);
});

test('finds the usual open guitar chords', () => {
  assert.ok(shapes('C').includes('x32010'));
  assert.ok(shapes('G').includes('320003'));
  assert.ok(shapes('D').includes('xx0232'));
  assert.ok(shapes('Am').includes('x02210'));
  assert.ok(shapes('E').includes('022100'));
  assert.ok(shapes('Em').includes('022000'));
  assert.ok(shapes('F').includes('133211'));
  assert.ok(shapes('D/F#')[0].startsWith('2'));
});

test('guitar shapes go up the neck and keep the root in the bass', () => {
  const list = guitarShapes(parseChord('Bb'));
  assert.ok(list.length >= 5);
  for (let i = 1; i < list.length; i++) assert.ok(list[i].position >= list[i - 1].position);
  for (const s of list) {
    const low = s.frets.findIndex((f) => f >= 0);
    assert.equal(([40, 45, 50, 55, 59, 64][low] + s.frets[low]) % 12, 10);
  }
});

test('piano notes and inversions', () => {
  assert.deepEqual(pianoNotes(parseChord('C')), [60, 64, 67]);
  assert.deepEqual(pianoNotes(parseChord('C'), 1), [64, 67, 72]);
  assert.equal(inversionCount(parseChord('C7')), 4);
  const slash = pianoNotes(parseChord('C/G'));
  assert.equal(slash[0] % 12, 7);
  assert.ok(slash[0] < slash[1] - 4);
});
