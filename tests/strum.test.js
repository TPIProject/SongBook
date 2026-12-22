import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStrum, formatStrum, nextStroke, divideBeat, emptyBeats, countLabels } from '../js/strum.js';
import { parseSong } from '../js/parser.js';
import { addStrum, setStrum, splitHeader, joinHeader, editRows, setChord } from '../js/edit.js';
import { lyricsText } from '../js/library.js';

const VERSE = '{strum: Intro / Verse | 102 bpm | D-D- -UDU D-D- -UDU}';
const CHORUS = '{strum: Chorus | 102 bpm | D-DU -UDU D-DU -UDU}';
const SONG = 'Title: Test\nArtist: Me\n\n[Verse]\nAm   G\nSome words\n';

test('a pattern line is read and written back the same', () => {
  const { strums } = parseSong(`Title: T\n${VERSE}\n${CHORUS}\n\n[Verse]\nAm\nla`);
  assert.equal(strums.length, 2);
  assert.equal(strums[0].name, 'Intro / Verse');
  assert.equal(strums[0].bpm, 102);
  assert.deepEqual(strums[0].beats[1], ['-', 'U', 'D', 'U']);
  assert.deepEqual(strums.map(formatStrum), [VERSE, CHORUS]);
});

test('name and tempo are optional, other text is not a pattern', () => {
  assert.deepEqual(parseStrum('d- xU'), { name: '', bpm: null, beats: [['D', '-'], ['x', 'U']] });
  assert.equal(parseStrum('slowly, with feeling'), null);
  assert.equal(parseStrum(''), null);
  assert.equal(formatStrum({ name: 'A | {b}', bpm: null, beats: [['D']] }), '{strum: A b | D}');
});

test('header lines after a pattern still count, and it is not part of the lyrics', () => {
  const text = `Title: T\n${VERSE}\nKey: G\n\nla la`;
  const song = parseSong(text);
  assert.equal(song.meta.key, 'G');
  assert.deepEqual(song.items.map((i) => i.type), ['line']);
  assert.equal(lyricsText(text).trim(), 'la la');
});

test('add, change and remove patterns in the song text', () => {
  const [verse, chorus] = parseSong(`${VERSE}\n${CHORUS}`).strums;
  const one = addStrum(SONG, verse);
  assert.equal(one, `Title: Test\nArtist: Me\n${VERSE}\n\n[Verse]\nAm   G\nSome words\n`);
  const two = addStrum(one, chorus);
  assert.deepEqual(parseSong(two).strums, [verse, chorus]);
  assert.deepEqual(parseSong(setStrum(two, 1, { ...chorus, bpm: 80 })).strums[1].bpm, 80);
  assert.equal(setStrum(setStrum(two, 0, null), 0, null), SONG);
  assert.equal(addStrum('la la', verse), `${VERSE}\n\nla la`);
  assert.equal(parseSong(addStrum('', verse)).strums.length, 1);
});

test('patterns survive the song editor', () => {
  const text = addStrum(SONG, parseSong(VERSE).strums[0]);
  const { fields, body } = splitHeader(text);
  assert.equal(fields.title, 'Test');
  assert.equal(parseSong(joinHeader(fields, body)).strums.length, 1);
  const row = editRows(body).find((r) => r.kind === 'lyric');
  assert.ok(!editRows(body).some((r) => r.text?.includes('strum')));
  assert.match(setChord(body, row.line, 0, 'C'), /\{strum: Intro/);
});

test('editing steps', () => {
  assert.deepEqual([nextStroke('-', 0), nextStroke('D', 0), nextStroke('U', 0), nextStroke('x', 0)], ['D', 'U', 'x', '-']);
  assert.equal(nextStroke('-', 1), 'U');
  assert.deepEqual(divideBeat(['D', 'U'], 4), ['D', '-', 'U', '-']);
  assert.deepEqual(divideBeat(['D', '-', 'U', 'U'], 2), ['D', 'U']);
  assert.equal(emptyBeats('3/4').length, 3);
  assert.deepEqual(emptyBeats('6/8').map((b) => b.length), [3, 3]);
  assert.deepEqual(countLabels(1, 4), ['2', 'e', '&', 'a']);
});
