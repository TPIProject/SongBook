import { test } from 'node:test';
import assert from 'node:assert/strict';
import { songInfo } from '../js/parser.js';
import {
  normalize, lyricsText, searchSongs, allTags, addTag, removeTag,
  buildExport, parseExport, planImport,
} from '../js/library.js';

const song = (id, title, artist, text, extra = {}) => ({ id, title, artist, text, tags: [], importedAt: 1, ...extra });

const lib = [
  song('1', 'Morning Road', 'Demo Band', 'G        D\nWalking down the morning road\nEm     C\nCarry what I cannot hold', { tags: ['Rock'] }),
  song('2', 'Waltz', 'Ана', '| D | A |\n| Little light | dancing |', { tags: ['waltz', 'rock'] }),
  song('3', 'Ёлочка', 'Народна', 'Am\nВ лесу родилась ёлочка'),
  song('4', 'Road Song', '', 'C\nNothing here'),
];

test('normalize folds case, accents and ё', () => {
  assert.equal(normalize('Café ЁЛКА'), 'cafe елка');
});

test('lyrics text leaves out chords and keeps bar lyrics', () => {
  assert.equal(lyricsText(lib[0].text), 'Walking down the morning road\nCarry what I cannot hold');
  assert.equal(lyricsText(lib[1].text), 'Little light dancing');
});

test('search by title, artist, lyrics and tags', () => {
  const ids = (q, o) => searchSongs(lib, q, o).map((r) => r.song.id);
  assert.deepEqual(ids('road'), ['4', '1']); // title starting with the query first
  assert.deepEqual(ids('ана'), ['2']);
  assert.deepEqual(ids('елочка'), ['3']);
  assert.deepEqual(ids('родилась'), ['3']);
  assert.deepEqual(ids('cannot hold'), ['1']);
  assert.deepEqual(ids('waltz'), ['2']);
  assert.deepEqual(ids('', { tag: 'ROCK' }), ['1', '2']);
  assert.deepEqual(ids('little', { tag: 'rock' }), ['2']);
  assert.deepEqual(ids('Am'), []); // chords are not lyrics
  const r = searchSongs(lib, 'cannot')[0];
  assert.equal(r.where, 'lyrics');
  assert.deepEqual(r.snippet, { before: 'Carry what I ', match: 'cannot', after: ' hold' });
});

test('tags', () => {
  assert.deepEqual(allTags(lib), [{ tag: 'Rock', count: 2 }, { tag: 'waltz', count: 1 }]);
  assert.deepEqual(addTag(lib[0], ' rock ').tags, ['Rock']);
  assert.deepEqual(addTag(lib[0], '#slow').tags, ['Rock', 'slow']);
  assert.deepEqual(removeTag(lib[0], 'ROCK').tags, []);
  assert.deepEqual(songInfo('Title: X\nTags: rock, slow; Rock\n\nla').tags, ['rock', 'slow']);
});

test('export and import round trip', () => {
  const data = JSON.stringify(buildExport(lib, 0));
  const { songs } = parseExport(data);
  assert.equal(songs.length, 4);
  assert.deepEqual(songs[2], { ...lib[2], fileName: '' });
  assert.throws(() => parseExport('{"a":1}'), /not a SongBook backup/);
  assert.throws(() => parseExport('nope'), /not a SongBook backup/);
});

test('import adds new songs, updates newer ones and skips duplicates', () => {
  const incoming = [
    { ...lib[0], tags: ['Rock', 'new'], updatedAt: 5 }, // newer copy
    { ...lib[1], tags: ['old'], updatedAt: 0 }, // older copy, same id
    { ...lib[2], id: 'other' }, // same text, other id
    song('9', 'Fresh', '', 'la la'),
  ];
  const plan = planImport(lib, incoming);
  assert.equal(plan.added, 1);
  assert.equal(plan.updated, 1);
  assert.equal(plan.unchanged, 2);
  assert.deepEqual(plan.toSave.map((s) => s.id), ['1', '9']);
});
