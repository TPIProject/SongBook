import { test } from 'node:test';
import assert from 'node:assert/strict';
import { songInfo } from '../js/parser.js';
import {
  normalize, lyricsText, searchSongs, allTags, addTag, removeTag,
  buildExport, parseExport, planImport, fileKind, titleFromFileName, moveItem, recentSongs, allArtists, artistKey,
  allAlbums, lastAddedSongs,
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

test('favorites and recent views', () => {
  const songs = lib.map((s, i) => ({ ...s, favorite: i % 2 === 0, openedAt: i === 3 ? 0 : 100 + i * (i === 1 ? 10 : 1) }));
  const ids = (q, o) => searchSongs(songs, q, o).map((r) => r.song.id);
  assert.deepEqual(ids('', { view: 'favorites' }), ['1', '3']); // title order
  assert.deepEqual(ids('', { view: 'recent' }), ['2', '3', '1']); // last opened first, never-opened left out
  assert.deepEqual(ids('road', { view: 'recent' }), ['1']);
  const many = Array.from({ length: 15 }, (_, i) => song('s' + i, 'T' + i, '', 'x' + i, { openedAt: i + 1 }));
  const recent = recentSongs(many);
  assert.equal(recent.length, 10);
  assert.equal(recent[0].id, 's14');
});

test('backup keeps favorites and opened times, and import only adds them', () => {
  const songs = [song('a', 'A', '', 'aa', { favorite: true, openedAt: 50 }), song('b', 'B', '', 'bb')];
  const back = parseExport(JSON.stringify(buildExport(songs)));
  assert.equal(back.songs[0].favorite, true);
  assert.equal(back.songs[0].openedAt, 50);
  assert.equal(back.songs[1].favorite, undefined);

  // Device: a not favorite, b favorite. Backup: a favorite, b not.
  const device = [song('a', 'A', '', 'aa', { openedAt: 10 }), song('b', 'B', '', 'bb', { favorite: true })];
  const plan = planImport(device, back.songs);
  const saved = Object.fromEntries(plan.toSave.map((s) => [s.id, s]));
  assert.deepEqual(Object.keys(saved), ['a']);
  assert.equal(saved.a.favorite, true);
  assert.equal(saved.a.openedAt, 50);
  assert.equal(plan.unchanged, 2);

  // Same text under another id still passes the favorite on.
  const plan2 = planImport([song('z', 'A', '', 'aa')], [song('a', 'A', '', 'aa', { favorite: true })]);
  assert.equal(plan2.toSave.length, 1);
  assert.equal(plan2.toSave[0].id, 'z');
  assert.equal(plan2.toSave[0].favorite, true);

  // A newer edit from the backup keeps the device's favorite.
  const plan3 = planImport([song('a', 'A', '', 'aa', { favorite: true })], [song('a', 'A2', '', 'aa', { updatedAt: 9 })]);
  assert.equal(plan3.updated, 1);
  assert.equal(plan3.toSave[0].favorite, true);
});

test('artists: one entry per artist, however it is spelled', () => {
  const songs = [
    song('1', 'Zebra', 'Café Band', ''),
    song('2', 'Apple', ' cafe  band ', ''),
    song('3', 'Mango', 'Café Band', ''),
    song('4', 'Loose', '', ''),
    song('5', 'Песен', 'Щурците', ''),
    song('6', 'Other', 'AC/DC', ''),
    song('7', 'Blank', '  ', ''),
    song('8', 'Missing', undefined, ''),
  ];
  assert.deepEqual(allArtists(songs).map((a) => [a.name, a.songs.map((s) => s.id)]), [
    ['AC/DC', ['6']],
    ['Café Band', ['2', '3', '1']], // songs by title, the most used spelling as the name
    ['Щурците', ['5']],
    ['', ['7', '4', '8']], // songs without an artist last
  ]);
  assert.equal(artistKey(' ЩУРЦИТЕ '), artistKey('Щурците'));
  assert.deepEqual(allArtists([]), []);
});

test('albums: read from the header, searched, filtered and kept in backups', () => {
  assert.equal(songInfo('Title: X\nAlbum: Blue Café\n\nla').album, 'Blue Café');
  const songs = [
    song('1', 'One', 'Ana', 'la', { album: 'Blue Café' }),
    song('2', 'Two', 'Ana', 'la la', { album: 'blue  cafe', tags: ['slow'] }),
    song('3', 'Three', 'Bo', 'blue sky', { album: 'Blue Café' }),
    song('4', 'Four', '', 'nothing'),
  ];
  const ids = (q, o) => searchSongs(songs, q, o).map((r) => r.song.id);
  assert.deepEqual(allAlbums(songs), [{ name: 'Blue Café', count: 3 }]);
  assert.deepEqual(ids('', { album: 'BLUE CAFE' }), ['1', '3', '2']);
  assert.deepEqual(ids('', { album: 'Blue Café', tag: 'slow' }), ['2']);
  assert.deepEqual(ids('bo cafe'), ['3']);
  assert.equal(searchSongs(songs, 'cafe')[0].where, 'album');

  assert.equal(parseExport(JSON.stringify(buildExport(songs))).songs[0].album, 'Blue Café');
  // A backup from before albums: taken from the header of the song.
  const old = buildExport([song('9', 'Old', '', 'Title: Old\nAlbum: First\n\nla')]);
  assert.equal(parseExport(JSON.stringify(old)).songs[0].album, 'First');
});

test('last added songs, newest first', () => {
  const songs = [1, 3, 2].map((n) => song(String(n), 'S' + n, '', 'x', { importedAt: n }));
  assert.deepEqual(lastAddedSongs(songs, 2).map((s) => s.id), ['3', '2']);
});
