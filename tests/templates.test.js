import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTemplate } from '../js/templates.js';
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
  assert.deepEqual(songInfo(text, 'x.txt'), { title: 'Примерна песен', artist: 'Група', tags: [] });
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
