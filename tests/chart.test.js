import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../js/parser.js';
import { buildChart, hasChart, chordParts } from '../js/chart.js';
import { canonicalPair } from '../js/edit.js';

const chart = (text) => buildChart(parseSong(text));
const names = (s) => s.bars.map((b) => b.chords.join(' '));

test('only songs with chords in labelled sections have a chart', () => {
  assert.equal(hasChart(parseSong('[A]\n| C | G |')), true);
  assert.equal(hasChart(parseSong('[Verse]\nC   G\nHello you')), true);
  assert.equal(hasChart(parseSong('C   G\nHello you')), false);
  assert.equal(hasChart(parseSong('[Verse]\nHello you')), false);
});

test('sections keep their bars and drop the lyrics', () => {
  const c = chart('Time: 4/4\n\n[A]\n| C  Am | Dm |\n| Hello there | you |\n| G | % |\n\n[B]\n| 3/4 F | C |');
  assert.equal(c.guessed, false);
  assert.deepEqual(c.sections.map((s) => s.label), ['A', 'B']);
  assert.deepEqual(names(c.sections[0]), ['C Am', 'Dm', 'G', '%']);
  assert.deepEqual(c.sections[0].bars.map((b) => b.time), ['4/4', null, null, null]);
  assert.deepEqual(c.sections[1].bars.map((b) => b.time), ['3/4', null]);
});

test('chords without bar lines get a bar each', () => {
  const c = chart('[Verse]\nC      G   Am\nHello there you');
  assert.equal(c.guessed, true);
  assert.deepEqual(names(c.sections[0]), ['C', 'G', 'Am']);
});

test('a section without chords takes them from the earlier one of its name', () => {
  const c = chart('[Verse 1]\n| C | G |\n[Chorus]\n| F | G |\n[Verse 2]\nMore words\n[Chorus]\n[Tab]\ne|-----0---|');
  assert.deepEqual(c.sections.map((s) => s.sameAs), [null, null, 'Verse 1', 'Chorus', null]);
  assert.deepEqual(names(c.sections[2]), ['C', 'G']);
  assert.deepEqual(names(c.sections[4]), []);
});

test('the second ending goes under the first', () => {
  const c = chart('[A]\n|: C | D | E | F |\n| G | A | B | 1. C A7 :| 2. C6 |\n');
  const { bars } = c.sections[0];
  assert.deepEqual(bars.map((b) => b.column), [0, 1, 2, 3, 0, 1, 2, 3, 3]);
  assert.deepEqual(bars.map((b) => b.ending).filter(Boolean), [1, 2]);
  assert.equal(bars[0].repeatStart, true);
  assert.equal(bars[7].repeatEnd, true);
});

test('endings survive the tap editor', () => {
  const p = canonicalPair('| C | 1. G :| 2. C |', '| la | la | la |');
  const { bars } = parseSong(p.chordLine + '\n' + p.lyricLine).items[0];
  assert.deepEqual(bars.map((b) => [b.ending, b.chords[0].name]), [[undefined, 'C'], [1, 'G'], [2, 'C']]);
});

test('chord names split into large and small parts', () => {
  assert.deepEqual(chordParts('F#m7b5/C#'), { root: 'F', accidental: '♯', kind: 'm7♭5', bass: 'C♯' });
  assert.deepEqual(chordParts('Bb'), { root: 'B', accidental: '♭', kind: '', bass: '' });
  assert.equal(chordParts('%').root, '%');
});

test('form letters are sections, chords in the same letters are not', () => {
  const labels = (t) => parseSong(t).items.filter((i) => i.type === 'section').map((i) => i.label);
  assert.deepEqual(labels('[A]\n| C |\nB:\n| D |\n[A2]\n| C |\nSection C\n| E |\nPart D:\n| E |'), ['A', 'B', 'A2', 'Section C', 'Part D']);
  assert.deepEqual(labels('A\nHello\nA  B\nthere\nPart of me'), []);
});

test('repeat counts reach the chart', () => {
  const c = chart('[A]\n|: C | D :| x4\n');
  assert.deepEqual(c.sections[0].bars.map((b) => b.repeatCount), [null, 4]);
});
