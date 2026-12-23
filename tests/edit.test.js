import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, classifyLines } from '../js/parser.js';
import {
  splitHeader, joinHeader, lyricWords, chordsByWord, canonicalPair, editRows, setChord, toggleBar,
  setTimeBefore, setTimeLine, usedChords, clearBars,
} from '../js/edit.js';

const lineOf = (s) => parseSong(s).items.find((i) => i.type === 'line' && i.lyric);

test('header fields split off and joined back', () => {
  const { fields, body } = splitHeader('Title: Song\nArtist: Me\nTags: rock\nKey: G\n\n[Verse]\nHello\n');
  assert.deepEqual(fields, { title: 'Song', artist: 'Me', key: 'G' });
  assert.equal(body, 'Tags: rock\n\n[Verse]\nHello');
  const text = joinHeader({ ...fields, time: '3/4' }, body);
  assert.equal(text, 'Title: Song\nArtist: Me\nKey: G\nTime: 3/4\n\nTags: rock\n\n[Verse]\nHello\n');
  const p = parseSong(text);
  assert.equal(p.meta.tags, 'rock');
  assert.equal(p.meta.time, '3/4');
  assert.deepEqual(splitHeader('{title: X}\nla la').fields, { title: 'X' });
});

test('words, gaps and bars of a lyric line', () => {
  const { words, gaps } = lyricWords('Walking down | the road');
  assert.deepEqual(words.map((w) => w.text), ['Walking', 'down', 'the', 'road']);
  assert.deepEqual(gaps.map((g) => g.bar), [false, true, false]);
  const by = chordsByWord('G           C', words);
  assert.deepEqual(by, [[{ name: 'G', pos: 0 }], [], [{ name: 'C', pos: 0 }], []]);
});

test('placing chords over a lyrics-only line', () => {
  let t = 'Title: X\n\nHello my friend\n';
  t = setChord(t, 2, 6, 'Am');
  assert.equal(t, 'Title: X\n\n      Am\nHello my friend\n');
  t = setChord(t, 3, 0, 'G');
  t = setChord(t, 3, 9, 'D/F#');
  assert.equal(t, 'Title: X\n\nG     Am D/F#\nHello my friend\n');
  assert.deepEqual(lineOf(t).chords, [{ name: 'G', pos: 0 }, { name: 'Am', pos: 6 }, { name: 'D/F#', pos: 9 }]);
  t = setChord(t, 3, 6, 'C'); // replace
  assert.deepEqual(lineOf(t).chords.map((c) => c.name), ['G', 'C', 'D/F#']);
  t = setChord(t, 3, 6, null);
  t = setChord(t, 3, 0, null);
  t = setChord(t, 3, 9, null);
  assert.equal(t, 'Title: X\n\nHello my friend\n'); // empty chord line removed
});

test('bars added and removed by tapping gaps keep chords in place', () => {
  let t = 'G        C\nHello my friend\n';
  t = toggleBar(t, 1, 1); // between "my" and "friend"
  assert.equal(t, 'G          C\nHello my | friend\n');
  const bars = parseSong(t).items[0].bars;
  assert.deepEqual(bars.map((b) => b.lyric), ['Hello my', 'friend']);
  assert.deepEqual(bars.map((b) => b.chords.map((c) => c.name)), [['G'], ['C']]);
  t = toggleBar(t, 1, 0);
  assert.equal(t, 'G            C\nHello | my | friend\n');
  assert.deepEqual(parseSong(t).items[0].bars.map((b) => b.chords.map((c) => c.name)), [['G'], [], ['C']]);
  t = clearBars(t, 1);
  assert.equal(t, 'G        C\nHello my friend\n');
});

test('chord over the gap moves with the next word', () => {
  let t = '         D\nOne two three\n';
  t = toggleBar(t, 1, 1);
  const bars = parseSong(t).items[0].bars;
  assert.deepEqual(bars.map((b) => b.chords.map((c) => c.name)), [[], ['D']]);
});

test('bars written on the chord line are turned into lyric bars when edited', () => {
  const src = '| D            | A               | Bm        G      |\n| Little light | dancing in the  | window of my  |\n';
  const pair = canonicalPair(...src.trimEnd().split('\n'));
  const before = parseSong(src).items[0].bars;
  const after = parseSong(pair.chordLine + '\n' + pair.lyricLine).items[0].bars;
  assert.deepEqual(after.map((b) => b.lyric), before.map((b) => b.lyric));
  assert.deepEqual(after.map((b) => b.chords.map((c) => c.name)), before.map((b) => b.chords.map((c) => c.name)));
  const rows = editRows(src);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].gaps.map((g) => g.bar), [false, true, false, false, true, false, false]);
  // Remove the bar between "light" and "dancing"
  const t = toggleBar(src, 1, 1);
  const bars = parseSong(t).items[0].bars;
  assert.deepEqual(bars.map((b) => b.lyric), ['Little light dancing in the', 'window of my']);
  assert.deepEqual(bars.map((b) => b.chords.map((c) => c.name)), [['D', 'A'], ['Bm', 'G']]);
});

test('time signature changes', () => {
  let t = 'Time: 4/4\n\n[Verse]\nG\nHello\n';
  t = setTimeBefore(t, 4, '3/4');
  assert.equal(t, 'Time: 4/4\n\n[Verse]\n{time: 3/4}\nG\nHello\n');
  assert.ok(parseSong(t).items.some((i) => i.type === 'time' && i.value === '3/4'));
  t = setTimeBefore(t, 5, '6/8');
  assert.match(t, /\{time: 6\/8\}/);
  t = setTimeLine(t, 3, null);
  assert.equal(t, 'Time: 4/4\n\n[Verse]\nG\nHello\n');
});

test('line kinds and used chords', () => {
  const { kinds, chordFor } = classifyLines('Title: X\n\n[Verse]\nG   D\nla la\n3/4\n{time: 4/4}\n| G | D |\ne|---0---3---|\n');
  assert.deepEqual(kinds, ['header', 'header', 'section', 'chords', 'lyric', 'time', 'time', 'chords', 'tab', 'blank']);
  assert.equal(chordFor.get(4), 3);
  assert.deepEqual(usedChords('G  D\nla la\nG\nmore'), ['G', 'D']);
});

test('repeat counts survive the tap editor and are not words', () => {
  const p = canonicalPair('|: C | G :| x4 |: D :| x3 | A |', '|: la | li :| x4 |: lo :| x3 | lu |');
  const { bars } = parseSong(p.chordLine + '\n' + p.lyricLine).items[0];
  assert.deepEqual(bars.map((b) => [b.lyric, b.chords[0].name, b.repeatStart, b.repeatEnd, b.repeatCount]), [
    ['la', 'C', true, false, undefined], ['li', 'G', false, true, 4], ['lo', 'D', true, true, 3], ['lu', 'A', false, false, undefined],
  ]);
  const { words, gaps } = lyricWords(p.lyricLine);
  assert.deepEqual(words.map((w) => w.text), ['la', 'li', 'lo', 'lu']);
  assert.ok(gaps.every((g) => g.bar));
  const t = setChord('   C    G\n|: la | li :| x4\n', 1, 8, 'Em');
  assert.equal(parseSong(t).items[0].bars[1].repeatCount, 4);
});

test('used chords are found next to bar signs', () => {
  assert.deepEqual(usedChords('|:G |A9 :|x4\n|:A9|Bm7:|\n').sort(), ['A9', 'Bm7', 'G']);
});
