import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, songInfo, isChordLine, isTabLine, isChordToken } from '../js/parser.js';

test('recognises chords', () => {
  for (const c of ['C', 'Am', 'F#m7', 'Bb', 'Dsus4', 'Cmaj7', 'G/B', 'D/F#', 'E7(#9)', 'Asus2', 'Cadd9', 'Bdim', 'N.C.', 'C#m7b5', '(G)'])
    assert.ok(isChordToken(c), c);
  for (const w of ['Hello', 'And', 'Am I', 'Be', 'Day', 'I'])
    assert.ok(!isChordToken(w), w);
});

test('chord lines vs lyric lines', () => {
  assert.ok(isChordLine('G      D/F#     Em'));
  assert.ok(isChordLine('| G | D | x2'));
  assert.ok(!isChordLine('A man walks down the road'));
  assert.ok(!isChordLine('Today is gonna be the day'));
});

test('tab lines', () => {
  assert.ok(isTabLine('e|-----3-----|'));
  assert.ok(isTabLine('B|--1h3p1-----|'));
  assert.ok(!isTabLine('| G | D |'));
  assert.ok(!isTabLine('Every step a little lighter'));
});

test('header, sections and chords above lyrics', () => {
  const s = parseSong('Title: T\nArtist: A\nKey: G\n\n[Verse]\nG       C\nHello my friend\n');
  assert.equal(s.meta.title, 'T');
  assert.equal(s.meta.key, 'G');
  assert.deepEqual(s.items[0], { type: 'section', label: 'Verse' });
  assert.deepEqual(s.items[1], { type: 'line', chords: [{ name: 'G', pos: 0 }, { name: 'C', pos: 8 }], lyric: 'Hello my friend' });
  assert.equal(s.hasBars, false);
});

test('bars on both lines', () => {
  const s = parseSong('Time: 3/4\n| D      | A  G  |\n| Little | light |');
  const bars = s.items[0];
  assert.equal(bars.type, 'bars');
  assert.equal(bars.bars.length, 2);
  assert.equal(bars.bars[0].lyric, 'Little');
  assert.deepEqual(bars.bars[1].chords.map((c) => c.name), ['A', 'G']);
  assert.ok(s.hasBars);
});

test('bars only on the chord line cut the lyric at word starts', () => {
  const s = parseSong('| G          | C        |\n  Walking down the road');
  const b = s.items[0].bars;
  assert.equal(b.length, 2);
  assert.equal(b[0].lyric + ' ' + b[1].lyric, 'Walking down the road');
  assert.ok(!b[1].lyric.startsWith('own'));
});

test('bars only on the lyric line', () => {
  const s = parseSong('G           C\nWalking down | the road');
  const b = s.items[0].bars;
  assert.equal(b.length, 2);
  assert.deepEqual(b[0].chords.map((c) => c.name), ['G']);
  assert.deepEqual(b[1].chords.map((c) => c.name), ['C']);
  assert.equal(b[1].lyric, 'the road');
});

test('lyrics split into bars without chords', () => {
  const s = parseSong('Little light | dancing in the | window');
  assert.equal(s.items[0].type, 'bars');
  assert.equal(s.items[0].bars.length, 3);
  assert.equal(s.items[0].bars[0].chords.length, 0);
});

test('time signature changes mid-song', () => {
  const s = parseSong('Time: 4/4\n| C | G |\n| 3/4 F | C |\n{time: 6/8}\n| D | D |\nTime: 4/4\n| E |');
  const bars = s.items.filter((i) => i.type === 'bars');
  assert.equal(bars[0].bars[0].time, null);
  assert.equal(bars[1].bars[0].time, '3/4');
  assert.deepEqual(bars[1].bars[0].chords, [{ name: 'F', pos: 0 }]);
  assert.equal(bars[2].bars[0].time, '6/8');
  assert.equal(bars[3].bars[0].time, '4/4');
  assert.deepEqual(s.items.filter((i) => i.type === 'time').map((i) => i.value), ['6/8', '4/4']);
});

test('repeat signs', () => {
  const s = parseSong('|: G | C :|');
  const b = s.items[0].bars;
  assert.equal(b.length, 2);
  assert.ok(b[0].repeatStart);
  assert.ok(b[1].repeatEnd);
});

test('tab blocks', () => {
  const s = parseSong('[Riff]\ne|---0---|\nB|---1---|\nG|---0---|\n\nsome words');
  assert.equal(s.items[1].type, 'tab');
  assert.equal(s.items[1].lines.length, 3);
  const t = parseSong('{start_of_tab}\nanything here\n  goes\n{end_of_tab}');
  assert.deepEqual(t.items[0], { type: 'tab', lines: ['anything here', '  goes'] });
});

test('title from file name', () => {
  assert.deepEqual(songInfo('la la', 'Oasis - Wonderwall.txt'), { title: 'Wonderwall', artist: 'Oasis', album: '', tags: [] });
  assert.deepEqual(songInfo('Title: X\nla', 'whatever.txt'), { title: 'X', artist: '', album: '', tags: [] });
  assert.deepEqual(songInfo('la', 'Моята песен.txt'), { title: 'Моята песен', artist: '', album: '', tags: [] });
});

test('Cyrillic lyrics are not chords', () => {
  const s = parseSong('Am        E\nА ти къде си\n');
  assert.equal(s.items[0].lyric, 'А ти къде си');
});

test('repeat counts', () => {
  const bars = (t) => parseSong(t).items[0].bars.map((b) => [b.chords.map((c) => c.name).join(' '), b.repeatCount]);
  for (const x of ['x4', 'X4', '4x', '(x4)', '×4', 'х4', 'x 4', 'x4 |']) {
    assert.deepEqual(bars(`|: G | C :| ${x}`), [['G', undefined], ['C', 4]], x);
  }
  assert.deepEqual(bars('|: G :|x3 D | A |'), [['G', 3], ['D', undefined], ['A', undefined]]);
  const two = parseSong('|: G :| x4 |: D :| x12').items[0].bars;
  assert.deepEqual(two.map((b) => [b.repeatStart, b.repeatEnd, b.repeatCount]), [[true, true, 4], [true, true, 12]]);
  assert.deepEqual(bars('|: G | 1. C :| 2. D |').map((b) => b[1]), [undefined, undefined, undefined]);
});

test('repeat counts with lyrics', () => {
  const read = (t) => parseSong(t).items[0].bars.map((b) => [b.lyric, b.chords.map((c) => c.name).join(' '), b.repeatCount]);
  const want = [['la la', 'G', undefined], ['di da', 'C', 3], ['end', 'D', undefined]];
  assert.deepEqual(read('|: G     | C     :| x3 | D   |\n|: la la | di da :|    | end |'), want);
  assert.deepEqual(read('|: G     | C     :|    | D   |\n|: la la | di da :| x3 | end |'), want);
  assert.deepEqual(read('|: G | C :| x3 | D |\n|: la la | di da :| x3 | end |'), want);
  assert.deepEqual(read('|: G | C :| D |\n|: la la | di da :| x3 | end |'), want);
  assert.deepEqual(read('   G       C              D\n|: la la | di da :| x3 | end |'), want);
  assert.deepEqual(read('|: G     | C     :| x3 D\n   la la   di da         end'), want);
});

test('chords may touch the repeat signs', () => {
  const s = parseSong('[преход]\n|:G |A9 |Bm7 |A9 :|x4 \n|:Bm7| A9| Bm7| Bm7:|\n');
  const rows = s.items.filter((i) => i.type === 'bars');
  assert.deepEqual(rows.map((r) => r.withLyrics), [false, false]);
  assert.deepEqual(rows.map((r) => r.bars.map((b) => b.chords.map((c) => c.name).join())), [['G', 'A9', 'Bm7', 'A9'], ['Bm7', 'A9', 'Bm7', 'Bm7']]);
  assert.deepEqual(rows.map((r) => [r.bars[0].repeatStart, r.bars[3].repeatEnd, r.bars[3].repeatCount]), [[true, true, 4], [true, true, undefined]]);
  assert.ok(!isChordLine('|:la la |di da:|'));
});
