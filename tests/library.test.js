import { test } from 'node:test';
import assert from 'node:assert/strict';
import { songInfo } from '../js/parser.js';
import {
  normalize, lyricsText, searchSongs, allTags, addTag, removeTag,
  buildExport, parseExport, planImport, fileKind, titleFromFileName, moveItem,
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
  const data = JSON.stringify(buildExport(lib, {}, 0));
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

test('attachment kinds and titles from file names', () => {
  assert.equal(fileKind('Song.gp5'), 'gp');
  assert.equal(fileKind('song.GPX'), 'gp');
  assert.equal(fileKind('chart.pdf'), 'pdf');
  assert.equal(fileKind('scan', 'application/pdf'), 'pdf');
  assert.equal(fileKind('photo.JPG'), 'image');
  assert.equal(fileKind('notes.txt', 'text/plain'), null);
  assert.deepEqual(titleFromFileName('Metallica - Nothing Else Matters.gp5'), { artist: 'Metallica', title: 'Nothing Else Matters' });
  assert.deepEqual(titleFromFileName('my_riff.gp'), { artist: '', title: 'my riff' });
});

test('setlist order', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 0, -1), ['a', 'b']);
});

test('export and import carry attachments, setlists and song settings', () => {
  const files = [{ id: 'f1', songId: '1', name: 'riff.gp', type: '', kind: 'gp', size: 3, addedAt: 2, data: 'AAEC' }];
  const setlists = [{ id: 's1', name: 'Gig', songIds: ['2', '1'], createdAt: 1, updatedAt: 1 }];
  const songs = [{ ...lib[0], transpose: 2, scrollSpeed: 6 }, lib[1]];
  const back = parseExport(JSON.stringify(buildExport(songs, { files, setlists })));
  assert.equal(back.songs[0].transpose, 2);
  assert.equal(back.songs[0].scrollSpeed, 6);
  assert.deepEqual(back.files, files);
  assert.deepEqual(back.setlists, setlists);
  // Version 1 backups still load.
  const v1 = parseExport(JSON.stringify({ format: 'songbook-library', version: 1, songs: [lib[0]] }));
  assert.deepEqual([v1.songs.length, v1.files.length, v1.setlists.length], [1, 0, 0]);
});

test('import maps attachments and setlists of duplicate songs to the song already here', () => {
  const incoming = [{ ...lib[2], id: 'other' }, song('9', 'Fresh', '', 'la la')];
  const files = [
    { id: 'f1', songId: 'other', name: 'a.pdf', size: 10, data: 'x' },
    { id: 'f2', songId: '9', name: 'b.gp', size: 5, data: 'y' },
    { id: 'f3', songId: '1', name: 'same.pdf', size: 7, data: 'z' },
  ];
  const setlists = [
    { id: 's1', name: 'Gig', songIds: ['other', '9'], updatedAt: 5 },
    { id: 's2', name: 'Old', songIds: ['1'], updatedAt: 1 },
  ];
  const plan = planImport(lib, incoming, {
    files,
    setlists,
    existingFiles: [{ id: 'e1', songId: '1', name: 'same.pdf', size: 7 }],
    existingSetlists: [{ id: 's2', name: 'Old', songIds: ['1', '2'], updatedAt: 3 }],
  });
  assert.deepEqual(plan.filesToSave.map((f) => [f.id, f.songId]), [['f1', '3'], ['f2', '9']]);
  assert.deepEqual(plan.setlistsToSave.map((x) => [x.id, x.songIds]), [['s1', ['3', '9']]]);
  assert.equal(plan.setlistsAdded, 1);
  assert.equal(plan.setlistsUpdated, 0);
});

test('songs without text (attachment only) are never treated as duplicates', () => {
  const plan = planImport([song('a', 'Riff', '', '')], [song('b', 'Other riff', '', '')]);
  assert.equal(plan.added, 1);
});
