// The song editor screen: the text with its header boxes, and a tap view to
// place chords over words and bar lines between them.

import {
  FIELDS, splitHeader, joinHeader, editRows, setChord, toggleBar, setTimeBefore, setTimeLine, timeOf,
  usedChords, layoutTokens, addStrum, isChordToken, isTimeToken,
} from './edit.js';
import { prettyChord } from './render.js';
import { editStrum } from './strumui.js';
import { parseSong } from './parser.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(label, onclick, cls) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}

function segmented(options, value, onChange) {
  const g = el('div', 'segmented');
  g.setAttribute('role', 'group');
  for (const [v, label] of options) {
    const b = button(label, () => {
      for (const x of g.children) x.setAttribute('aria-pressed', String(x === b));
      onChange(v);
    });
    b.setAttribute('aria-pressed', String(v === value));
    g.append(b);
  }
  return g;
}

const ROOTS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const QUALITIES = ['', 'm', '7', 'm7', 'maj7', 'sus2', 'sus4', 'add9', 'dim', '6', '9'];
const TIMES = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'];

/**
 * Draws the editor into `view`.
 * @param {object} o
 * @param {{text:string}} o.song
 * @param {string[]} o.albums  album names to suggest
 * @param {(text:string)=>Promise<void>} o.onSave
 * @param {Function} o.modal  modal(title, build) from the app
 * @param {Function} o.toast
 * @param {{mode?:string, tap?:string}} o.prefs  remembered tab choices
 * @returns {{isDirty: () => boolean}}
 */
export function showEditor(view, { song, albums = [], onSave, modal, toast, prefs, isNew }) {
  const start = splitHeader(song.text || '');
  const fields = { ...start.fields };
  if (!fields.title && song.title && !isNew) fields.title = song.title;
  if (!fields.artist && song.artist) fields.artist = song.artist;
  if (!fields.album && song.album) fields.album = song.album;
  let body = start.body;
  const initial = joinHeader(start.fields, start.body);
  const undo = [];
  let mode = prefs.mode === 'tap' ? 'tap' : 'text';
  let tapMode = prefs.tap === 'bars' ? 'bars' : 'chords';

  const current = () => joinHeader(fields, body);
  const isDirty = () => current() !== initial && !(isNew && !body.trim() && !Object.values(fields).some((v) => String(v).trim()));

  view.replaceChildren();
  const top = el('div', 'tools editor-tools');
  const undoBtn = button('↶', () => {
    if (!undo.length) return;
    body = undo.pop();
    draw();
  });
  undoBtn.setAttribute('aria-label', 'Undo');
  undoBtn.title = 'Undo';
  const save = button('Save', async () => {
    save.disabled = true;
    try { await onSave(current()); } finally { save.disabled = false; }
  }, 'primary');
  top.append(
    segmented([['text', 'Text'], ['tap', 'Chords & bars']], mode, (v) => { mode = v; prefs.mode = v; draw(); }),
    el('span', 'spacer'),
    undoBtn,
    save
  );
  const box = el('div', 'editor');
  view.append(top, box);

  const change = (next) => {
    if (next === body) return;
    undo.push(body);
    if (undo.length > 100) undo.shift();
    body = next;
    draw();
  };

  function draw() {
    undoBtn.hidden = mode !== 'tap';
    undoBtn.disabled = !undo.length;
    box.replaceChildren(mode === 'text' ? textView() : tapView());
  }

  // ---------- Text ----------

  function textView() {
    const wrap = el('div', 'edit-text');
    const grid = el('div', 'field-grid');
    for (const [k, label] of FIELDS) {
      const f = el('label', 'field' + (['title', 'artist', 'album'].includes(k) ? ' wide' : ''));
      f.append(el('span', null, label));
      const input = el('input');
      input.value = fields[k] || '';
      input.autocomplete = 'off';
      if (k === 'time') input.placeholder = '4/4';
      if (k === 'tempo') { input.placeholder = 'bpm'; input.inputMode = 'numeric'; }
      if (k === 'capo') input.inputMode = 'numeric';
      if (k === 'key') input.placeholder = 'G';
      if (k === 'album' && albums.length) {
        // Names already in the library, so one album is spelled the same everywhere.
        const list = el('datalist');
        list.id = 'album-names';
        for (const name of albums) {
          const o = el('option');
          o.value = name;
          list.append(o);
        }
        input.setAttribute('list', list.id);
        f.append(list);
      }
      input.oninput = () => { fields[k] = input.value; };
      f.append(input);
      grid.append(f);
    }
    const ta = el('textarea', 'edit-body');
    ta.value = body;
    ta.spellcheck = false;
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('wrap', 'off');
    ta.setAttribute('aria-label', 'Song text');
    ta.placeholder = '[Verse]\nG              D\nChords on their own line above the lyrics\n\nUse | between words for bars.';
    ta.oninput = () => { if (undo.length) undo.length = 0; body = ta.value; };
    const insert = (s) => {
      const { selectionStart: a, selectionEnd: b, value } = ta;
      ta.setRangeText(s, a, b, 'end');
      body = ta.value;
      ta.focus();
      void value;
    };
    const atLineStart = (s) => {
      const a = ta.selectionStart;
      const before = ta.value.slice(0, a);
      insert((before && !before.endsWith('\n') ? '\n' : '') + s + '\n');
    };
    const helpers = el('div', 'edit-helpers');
    helpers.append(
      el('span', 'muted', 'Insert:'),
      button('[Section]', async () => {
        const name = await pickSection();
        if (name) atLineStart('[' + name + ']');
      }),
      button('Bar |', () => insert(' | ')),
      button('Time change', async () => {
        const t = await pickTime('Time change');
        if (t) atLineStart('{time: ' + t + '}');
      }),
      button('Strumming', async () => {
        const { items } = parseSong(body);
        const pattern = await editStrum(modal, {
          time: fields.time,
          tempo: parseInt(fields.tempo, 10) || null,
          sections: items.filter((it) => it.type === 'section').map((it) => it.label),
        });
        if (!pattern) return;
        body = ta.value = addStrum(body, pattern);
        undo.length = 0;
        fit();
      }),
      button('Tab block', () => atLineStart('{start_of_tab}\ne|----------------|\nB|----------------|\nG|----------------|\nD|----------------|\nA|----------------|\nE|----------------|\n{end_of_tab}'))
    );
    const help = el('p', 'muted edit-help');
    help.textContent = 'Chords go on their own line above the lyrics. Use the "Chords & bars" tab to place chords ' +
      'and bar lines by tapping instead.';
    wrap.append(grid, helpers, ta, help);
    // Grow the box with the text.
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(240, ta.scrollHeight + 4) + 'px'; };
    ta.addEventListener('input', fit);
    requestAnimationFrame(fit);
    return wrap;
  }

  // ---------- Tap: chords & bars ----------

  function tapView() {
    const wrap = el('div', 'edit-tap');
    const head = el('div', 'tap-head');
    head.append(segmented([['chords', 'Chords'], ['bars', 'Bars']], tapMode, (v) => { tapMode = v; prefs.tap = v; draw(); }));
    const hint = el('span', 'muted');
    hint.textContent = tapMode === 'chords'
      ? 'Tap a word to put a chord over it, or to change or remove one.'
      : 'Tap between two words to add a bar line, tap a bar line to remove it.';
    head.append(hint);
    wrap.append(head);
    if (song.transpose) wrap.append(el('p', 'muted', 'Chords are shown in the original key here.'));

    const rows = editRows(body);
    if (!rows.some((r) => r.kind === 'lyric')) {
      wrap.append(el('p', 'muted', 'There are no lyrics yet. Write or paste them in the Text tab first.'));
    }
    const sheet = el('div', 'tap-sheet');
    for (const row of rows) sheet.append(drawRow(row));
    wrap.append(sheet);
    return wrap;
  }

  function drawRow(row) {
    switch (row.kind) {
      case 'section': return el('div', 'tap-section', row.text.trim().replace(/^\[|\]$/g, ''));
      case 'blank': return el('div', 'tap-blank');
      case 'time': {
        const b = button('Time ' + timeOf(row.text), async () => {
          const t = await pickTime('Time signature', timeOf(row.text), true);
          if (t === undefined) return;
          change(setTimeLine(body, row.line, t || null));
        }, 'tap-time');
        b.title = 'Change or remove this time signature change';
        return b;
      }
      case 'lyric': return lyricRow(row);
      default: {
        const pre = el('pre', 'tap-other', row.text);
        pre.title = 'Edit this line in the Text tab';
        return pre;
      }
    }
  }

  function lyricRow(row) {
    const line = el('div', 'tap-line ' + tapMode);
    if (tapMode === 'bars') {
      const t = button('⏱', async () => {
        const v = await pickTime('Time signature from this line');
        if (v) change(setTimeBefore(body, row.line, v));
      }, 'tap-line-time');
      t.title = 'Time signature change from this line';
      t.setAttribute('aria-label', 'Time signature change from this line');
      line.append(t);
    }
    row.words.forEach((w, i) => {
      const chords = row.chords[i];
      const word = el(tapMode === 'chords' ? 'button' : 'span', 'tap-word' + (chords.length ? ' has-chord' : ''));
      if (tapMode === 'chords') word.type = 'button';
      const chordRow = el('span', 'tap-chords', chords.length ? layoutTokens(chords.map((c) => ({ text: prettyChord(c.name), pos: c.pos }))) : '\u00a0');
      word.append(chordRow, el('span', 'tap-text', w.text));
      if (tapMode === 'chords') word.onclick = () => editChord(row, i);
      line.append(word);
      const gap = row.gaps[i];
      if (!gap) return;
      if (tapMode === 'bars') {
        const g = button(gap.bar ? '|' : '', () => change(toggleBar(body, row.line, i)), 'tap-gap' + (gap.bar ? ' bar' : ''));
        g.setAttribute('aria-label', gap.bar ? 'Remove bar line' : 'Add bar line');
        line.append(g);
      } else {
        line.append(el('span', 'tap-space' + (gap.bar ? ' bar' : ''), gap.bar ? '|' : ''));
      }
    });
    return line;
  }

  // ---------- Pickers ----------

  async function editChord(row, wordIdx) {
    const w = row.words[wordIdx];
    const existing = row.chords[wordIdx];
    const known = usedChords(body);
    const result = await modal('Chord over "' + w.text + '"', (mbox, close) => {
      let pos = existing.length ? existing[0].pos : 0;
      const nameAt = (p) => existing.find((c) => c.pos === p)?.name || '';

      // Which letter the chord starts on (for chords in the middle of a word).
      const letters = el('div', 'letter-row');
      const drawLetters = () => {
        letters.replaceChildren();
        if (w.text.length < 2) return;
        [...w.text].forEach((ch, p) => {
          const b = button(ch, () => { pos = p; input.value = nameAt(p); syncParts(); drawLetters(); }, 'letter');
          b.setAttribute('aria-pressed', String(p === pos));
          const c = existing.find((x) => x.pos === p);
          if (c) b.dataset.chord = prettyChord(c.name);
          letters.append(b);
        });
      };

      const input = el('input', 'chord-input');
      input.value = nameAt(pos);
      input.placeholder = 'e.g. Am7';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('aria-label', 'Chord name');

      // Builder: root, ♯/♭, kind.
      let parts = { root: '', acc: '', qual: '' };
      const syncParts = () => {
        const m = /^([A-G])(#|b)?(.*)$/.exec(input.value.trim());
        parts = m ? { root: m[1], acc: m[2] || '', qual: m[3] } : { root: '', acc: '', qual: '' };
        for (const b of builder.querySelectorAll('button')) {
          const { k, v } = b.dataset;
          b.setAttribute('aria-pressed', String(parts[k] === v && (k !== 'qual' || parts.root !== '')));
        }
      };
      const setPart = (k, v) => {
        if (k === 'acc' && parts.acc === v) v = '';
        parts[k] = v;
        if (!parts.root) parts.root = 'C';
        input.value = parts.root + parts.acc + parts.qual;
        syncParts();
      };
      const builder = el('div', 'chord-builder');
      const r1 = el('div', 'chip-row');
      for (const r of ROOTS) { const b = button(r, () => setPart('root', r), 'pick-chip'); b.dataset.k = 'root'; b.dataset.v = r; r1.append(b); }
      for (const [a, label] of [['#', '♯'], ['b', '♭']]) { const b = button(label, () => setPart('acc', a), 'pick-chip'); b.dataset.k = 'acc'; b.dataset.v = a; r1.append(b); }
      const r2 = el('div', 'chip-row');
      for (const q of QUALITIES) { const b = button(q || 'maj', () => setPart('qual', q), 'pick-chip'); b.dataset.k = 'qual'; b.dataset.v = q; r2.append(b); }
      builder.append(r1, r2);
      input.oninput = syncParts;

      const ok = () => {
        const v = input.value.trim();
        if (!v) { close({ pos, name: null }); return; }
        if (!isChordToken(v) && v !== '%') { toast('"' + v + '" is not a chord name'); return; }
        close({ pos, name: v });
      };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };

      if (known.length) {
        const usedRow = el('div', 'chip-row used');
        usedRow.append(el('span', 'muted', 'In this song:'));
        for (const c of known.slice(0, 16)) {
          usedRow.append(button(prettyChord(c), () => { input.value = c; syncParts(); ok(); }, 'pick-chip chord-chip'));
        }
        mbox.append(usedRow);
      }
      drawLetters();
      if (w.text.length > 1) mbox.append(el('div', 'muted', 'Starts on:'), letters);
      mbox.append(input, builder);
      syncParts();
      const foot = el('div', 'modal-foot');
      const remove = button('Remove', () => close({ pos, name: null }), 'danger');
      remove.hidden = !existing.length;
      foot.append(remove, el('span', 'spacer'), button('OK', ok, 'primary'));
      mbox.append(foot);
      if (!known.length) setTimeout(() => input.focus(), 50);
    });
    if (!result) return;
    if (!result.name && !existing.some((c) => c.pos === result.pos)) return;
    let next = body;
    // One chord on the word and another letter picked: the chord moves there.
    const only = existing.length === 1 ? existing[0] : null;
    if (result.name && only && only.pos !== result.pos) next = setChord(next, row.line, w.start + only.pos, null);
    // If that emptied the chord line it was taken out: the lyric line moved up one.
    const lines = (t) => t.replace(/\s+$/, '').split('\n').length;
    const li = row.line - (lines(body) - lines(next));
    change(setChord(next, li, w.start + result.pos, result.name));
  }

  function pickTime(title, value = '', allowRemove = false) {
    return modal(title, (mbox, close) => {
      const row = el('div', 'chip-row');
      for (const t of TIMES) {
        const b = button(t, () => close(t), 'pick-chip');
        b.setAttribute('aria-pressed', String(t === value));
        row.append(b);
      }
      const input = el('input', 'chord-input');
      input.placeholder = 'Other, e.g. 9/8';
      input.inputMode = 'numeric';
      const ok = () => {
        const v = input.value.trim();
        if (!isTimeToken(v)) { toast('Write it like 3/4'); return; }
        close(v);
      };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      const foot = el('div', 'modal-foot');
      if (allowRemove) foot.append(button('Remove', () => close(''), 'danger'));
      foot.append(el('span', 'spacer'), button('OK', ok));
      mbox.append(row, input, foot);
    });
  }

  function pickSection() {
    return modal('Section', (mbox, close) => {
      const row = el('div', 'chip-row');
      for (const s of ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro']) row.append(button(s, () => close(s), 'pick-chip'));
      const input = el('input', 'chord-input');
      input.placeholder = 'Other name';
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); close(input.value.trim()); } };
      const foot = el('div', 'modal-foot');
      foot.append(button('OK', () => close(input.value.trim())));
      mbox.append(row, input, foot);
    });
  }

  draw();
  return { isDirty };
}
