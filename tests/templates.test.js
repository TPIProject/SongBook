import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTemplate, sheetText } from '../js/templates.js';
import { parseSong, songInfo } from '../js/parser.js';

const AKORDITE = [
  '\uFEFFЗаглавие: Примерна песен',
  'Изпълнител: Група',
  'Източник: https://www.akordite.com/index.php?option=com_chordbase&song_id=1',
  '',
  '--- Текст и акорди ---',
  '',
  'Изпратил: someone ',
  '',
  ' Dm',
  'Първи ред на песента  ',
  '                 Bb       C        A',
  'Втори ред, по-къс от акордите',
  '',
  '  ',
  '',
  'Соло',
  '',
  'Dm Bb E Gm',
  'Трети ред',
  '',
].join('\r\n');

test('akordite.com: title, artist and song are taken, the rest is left out', () => {
  const text = applyTemplate(AKORDITE);
  assert.deepEqual(songInfo(text, 'x.txt'), { title: 'Примерна песен', artist: 'Група', album: '', tags: [] });
  assert.doesNotMatch(text, /Източник|akordite|Текст и акорди|Изпратил|someone/);
  const { items } = parseSong(text);
  assert.deepEqual(items.map((i) => i.type), ['line', 'line', 'blank', 'section', 'blank', 'line']);
  assert.deepEqual(items[0].chords, [{ name: 'Dm', pos: 1 }]);
  assert.deepEqual(items[1].chords.map((c) => [c.name, c.pos]), [['Bb', 17], ['C', 26], ['A', 35]]);
  assert.equal(items[3].label, 'Соло');
});

test('akordite.com: works without artist, source and sender', () => {
  assert.equal(applyTemplate('Заглавие: Т\n--- Текст ---\nC\nла ла'), 'Title: Т\n\nC\nла ла\n');
});

test('applying a template twice changes nothing more', () => {
  const once = applyTemplate(AKORDITE);
  assert.equal(applyTemplate(once), once);
});

test('other files are left exactly as they are', () => {
  for (const t of ['', 'Title: A\r\n\r\nC\r\nla  \r\n', 'Заглавие: само това\n\nC\nла', 'G\nИзпратил: x\n--- a ---'])
    assert.equal(applyTemplate(t), t);
});

test('Ultimate Guitar PDF: lines read off the pages become a song', () => {
  const l = (text, gap = 0) => ({ text, gap });
  const text = sheetText({
    title: 'Paper Boats Ukulele',
    artist: 'Someone',
    strums: [
      { name: 'Verse', bpm: 102, beats: [['D', '-', 'D', '-'], ['-', 'U', 'D', 'U']] },
      { name: '', bpm: null, beats: [['D', 'U']] },
    ],
    pages: [
      [l('[Verse 1]'), l('Am   G'), l('La la la'), l('    C')],
      [l('La la'), l('[Solo] (slowly)', 1), l('A|-----0-3-----| x4', 1), l('E|-------------|   h = hammer on'), l('Am', 1), l('La')],
      [l('[Chorus]'), l('C'), l('La')],
    ],
  });
  assert.equal(text, `Title: Paper Boats
Artist: Someone
{strum: Verse | 102 bpm | D-D- -UDU}
{strum: DU}

[Verse 1]
Am   G
La la la
    C
La la

[Solo (slowly)]

{start_of_tab}
A|-----0-3-----| x4
E|-------------|   h = hammer on
{end_of_tab}

Am
La

[Chorus]
C
La
`);
  assert.deepEqual(songInfo(text), { title: 'Paper Boats', artist: 'Someone', album: '', tags: [] });
  assert.equal(parseSong(text).items.filter((i) => i.type === 'tab').length, 1);
});

test('Ultimate Guitar PDF: a title that is only a sheet word is kept', () => {
  const title = (t) => sheetText({ title: t, artist: '', pages: [] }).split('\n')[0];
  assert.equal(title('Chords'), 'Title: Chords');
  assert.equal(title('Riptide Chords'), 'Title: Riptide');
  assert.equal(title('Black Tab'), 'Title: Black');
  assert.equal(title('All About That Bass Tab'), 'Title: All About That Bass');
});
