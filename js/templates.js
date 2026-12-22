// Known song file layouts ("templates"). Files saved from a certain site or
// tool all look the same, so the app can pick out the title, artist and song
// and leave the rest behind. The result is ordinary SongBook text (see
// README). No DOM access, tested in Node.
//
// To support another layout, add an entry to TEMPLATES. read(lines) gets the
// normalized lines of the file and returns { title, artist, body } with body
// as a list of lines, or null when the file has a different layout.

import { normalizeLines } from './parser.js';

// Bulgarian section names alone on a line, e.g. "Соло", "Припев 2:".
const BG_SECTION = /^\s*((?:соло|припев|куплет|интро|вступление|бридж|мост|финал|инструментал)(?:\s*\d+)?)\s*:?\s*$/i;

/**
 * akordite.com:
 *   Заглавие: <title>
 *   Изпълнител: <artist>
 *   Източник: <link>            (left out)
 *   --- Текст и акорди ---      (left out)
 *   Изпратил: <user>            (left out)
 *   <chords above lyrics>
 */
function readAkordite(lines) {
  const header = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^-{2,}\s*[^-\s].*-{2,}$/.test(line)) break;
    const m = /^(заглавие|изпълнител|източник)\s*:\s*(.*)$/i.exec(line);
    if (!m) return null;
    header[m[1].toLowerCase()] = m[2];
  }
  if (i === lines.length || !header['заглавие']) return null;

  let body = lines.slice(i + 1);
  const first = body.findIndex((l) => l.trim());
  if (first >= 0 && /^\s*изпратил\s*:/i.test(body[first])) body = body.slice(first + 1);
  body = body.map((l) => {
    const m = BG_SECTION.exec(l);
    return m ? `[${m[1]}]` : l;
  });
  return { title: header['заглавие'], artist: header['изпълнител'] || '', body };
}

const TEMPLATES = [readAkordite];

/** Song text in the app's own format; text in no known layout is returned as is. */
export function applyTemplate(text) {
  const lines = normalizeLines(text);
  for (const read of TEMPLATES) {
    const song = read(lines);
    if (!song) continue;
    const head = [`Title: ${song.title}`];
    if (song.artist) head.push(`Artist: ${song.artist}`);
    // No blank lines at the ends, and never more than one in a row.
    const body = song.body.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    return `${head.join('\n')}\n\n${body}\n`;
  }
  return text;
}
