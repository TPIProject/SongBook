// Strumming patterns on screen: the arrows, playing them, and the editor.

import {
  DOWN, UP, MUTE, REST, MAX_BEATS, countLabels, nextStroke, divideBeat, emptyBeats, clampBpm, parseStrum,
} from './strum.js';
import { audioContext } from './chordui.js';

const DEFAULT_BPM = 90;
const TEMPO_STEP = 5;
const OPEN_G = [43, 47, 50, 55, 59, 67];
const STROKE_NAME = { [DOWN]: 'down', [UP]: 'up', [MUTE]: 'muted', [REST]: 'nothing' };
const DIVISIONS = [[2, 'Eighths'], [3, 'Triplets'], [4, 'Sixteenths']];
const PRESETS = ['D- D- D- D-', 'D- DU D- DU', 'D- DU -U DU'];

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

function strokeIcon(stroke) {
  const box = el('span', 'st-stroke');
  if (stroke === REST) return box;
  const d = {
    [DOWN]: 'M6 2V21M2 16L6 22L10 16',
    [UP]: 'M6 22V3M2 8L6 2L10 8',
    [MUTE]: 'M2 8L10 16M10 8L2 16',
  }[stroke];
  box.innerHTML = `<svg viewBox="0 0 12 24" aria-hidden="true"><path d="${d}"/></svg>`;
  return box;
}

/**
 * The pattern as arrows over the count.
 * @param {string[][]} beats
 * @param {(beat: number, step: number) => void} [onTap] makes the steps buttons
 * @returns {{el: HTMLElement, steps: HTMLElement[]}}
 */
function drawPattern(beats, onTap) {
  const box = el('div', 'st-pattern' + (onTap ? ' editing' : ''));
  const steps = [];
  beats.forEach((beat, b) => {
    const group = el('div', 'st-beat div' + beat.length);
    const labels = countLabels(b, beat.length);
    beat.forEach((stroke, i) => {
      const step = onTap ? button(null, () => onTap(b, i), 'st-step') : el('span', 'st-step');
      if (onTap) step.setAttribute('aria-label', `Beat ${b + 1}, step ${i + 1}: ${STROKE_NAME[stroke]}`);
      step.append(strokeIcon(stroke), el('span', i ? 'st-count' : 'st-count on-beat', labels[i] || '\u00a0'));
      group.append(step);
      steps.push(step);
    });
    box.append(group);
  });
  if (!onTap) {
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', 'Strumming: ' + beats.flat().map((s) => STROKE_NAME[s]).join(', '));
  }
  return { el: box, steps };
}

// ---------- Playing ----------

function playStroke(ctx, out, stroke, notes, t) {
  if (stroke === MUTE) {
    const len = Math.floor(ctx.sampleRate * 0.05);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0.9;
    src.connect(f).connect(g).connect(out);
    src.start(t);
    return;
  }
  // Down goes from the low strings to the high ones; up catches the high ones, lighter.
  const strings = stroke === DOWN ? notes : [...notes].reverse().slice(0, 4);
  const level = (stroke === DOWN ? 0.55 : 0.4) / Math.max(3, strings.length);
  strings.forEach((m, i) => {
    const at = t + i * 0.008;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 440 * Math.pow(2, (m - 69) / 12);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, at);
    f.frequency.exponentialRampToValueAtTime(700, at + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    osc.connect(f).connect(g).connect(out);
    osc.start(at);
    osc.stop(at + 0.6);
  });
}

function playClick(ctx, out, first, t) {
  const osc = ctx.createOscillator();
  osc.frequency.value = first ? 1600 : 1100;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.16, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + 0.05);
}

let stopCurrent = null; // only one pattern plays at a time

/**
 * Loops a pattern until stopped, with a quiet click on every beat.
 * @param {object} o
 * @param {() => string[][]} o.beats  read again at every step, so edits are heard at once
 * @param {() => number} o.bpm
 * @param {() => number[]|null} [o.chordNotes]
 * @param {(step: number) => void} o.onStep  index of the step now sounding, -1 when stopped
 * @returns {() => void} stop
 */
function loopPattern({ beats, bpm, chordNotes, onStep }) {
  stopCurrent?.();
  const ctx = audioContext();
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  const notes = chordNotes?.() || OPEN_G;
  let beat = 0;
  let step = 0;
  let next = ctx.currentTime + 0.1;
  let queue = []; // steps already given to the audio, still to be lit up
  let raf = 0;

  // Sound is planned a little ahead, so a busy screen doesn't make it stumble.
  const plan = () => {
    // After a pause of the audio, go on from now instead of catching up.
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
    while (next < ctx.currentTime + 0.15) {
      const all = beats();
      if (beat >= all.length) { beat = 0; step = 0; }
      if (step >= all[beat].length) step = 0;
      const stroke = all[beat][step];
      if (step === 0) playClick(ctx, out, beat === 0, next);
      if (stroke !== REST) playStroke(ctx, out, stroke, notes, next);
      queue.push({ at: next, index: all.slice(0, beat).reduce((n, b) => n + b.length, 0) + step });
      next += 60 / bpm() / all[beat].length;
      if (++step >= all[beat].length) { step = 0; beat++; }
    }
  };
  const light = () => {
    let now = null;
    while (queue.length && queue[0].at <= ctx.currentTime) now = queue.shift();
    if (now) onStep(now.index);
    raf = requestAnimationFrame(light);
  };
  const onHide = () => { if (document.hidden) stop(); };

  function stop() {
    if (stopCurrent !== stop) return;
    stopCurrent = null;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onHide);
    out.disconnect();
    queue = [];
    onStep(-1);
  }
  stopCurrent = stop;
  document.addEventListener('visibilitychange', onHide);
  plan();
  const timer = setInterval(plan, 40);
  light();
  return stop;
}

/** A ▶ / ■ button for a pattern. steps() gives the elements to light up. */
function playButton({ beats, bpm, chordNotes, steps }) {
  let stop = null;
  const b = button('▶', () => {
    if (stop) { stop(); return; }
    stop = loopPattern({
      beats,
      bpm,
      chordNotes,
      onStep: (n) => {
        steps().forEach((s, i) => s.classList.toggle('now', i === n));
        if (n < 0) { stop = null; show(); }
      },
    });
    show();
  }, 'st-play');
  const show = () => {
    b.textContent = stop ? '■' : '▶';
    b.setAttribute('aria-label', stop ? 'Stop' : 'Play the pattern');
  };
  show();
  return { el: b, stop: () => stop?.() };
}

// ---------- On the song page ----------

/**
 * The strumming patterns of a song, with buttons to play, add and edit them.
 * @param {object} o
 * @param {object[]} o.strums  from parseSong
 * @param {number|null} o.tempo  the song's tempo, for patterns without their own
 * @param {string} [o.time]  the song's time signature
 * @param {string[]} o.sections  section names, offered as pattern names
 * @param {() => number[]|null} o.chordNotes  MIDI notes to strum
 * @param {Function} o.modal
 * @param {(index: number|null, pattern: object|null) => Promise<object[]>} o.onChange
 *   saves a new (index null), changed or removed (pattern null) pattern and returns the new list
 * @returns {{el: HTMLElement, stop: () => void}}
 */
export function strumPanel({ strums, tempo, time, sections, chordNotes, modal, onChange }) {
  const box = el('div', 'strums');
  let players = [];
  const stop = () => players.forEach((p) => p.stop());

  const edit = async (index) => {
    stop();
    const result = await editStrum(modal, { pattern: strums[index], tempo, time, sections, chordNotes });
    if (result === undefined) return;
    strums = await onChange(index, result);
    draw();
  };

  function card(p, index) {
    const c = el('div', 'strum');
    const written = p.bpm || tempo || DEFAULT_BPM;
    let bpm = written;
    const pattern = drawPattern(p.beats);
    const player = playButton({ beats: () => p.beats, bpm: () => bpm, chordNotes, steps: () => pattern.steps });
    players.push(player);

    // Practice tempo: not saved.
    const label = button('', () => setBpm(written), 'st-bpm');
    label.title = 'Playing speed. Tap to go back to ' + written + ' bpm.';
    const setBpm = (n) => {
      bpm = clampBpm(n);
      label.textContent = bpm + ' bpm';
      label.classList.toggle('active', bpm !== written);
    };
    setBpm(written);
    const slower = button('−', () => setBpm(bpm - TEMPO_STEP));
    slower.setAttribute('aria-label', 'Play slower');
    const faster = button('+', () => setBpm(bpm + TEMPO_STEP));
    faster.setAttribute('aria-label', 'Play faster');
    const speed = el('span', 'group');
    speed.append(slower, label, faster);
    const change = button('Edit', () => edit(index), 'st-edit');
    change.setAttribute('aria-label', 'Edit strumming pattern' + (p.name ? ' ' + p.name : ''));

    const row = el('div', 'st-controls');
    row.append(player.el, speed, el('span', 'spacer'), change);
    c.append(el('div', 'st-name', p.name || 'Strumming'), pattern.el, row);
    return c;
  }

  function draw() {
    stop();
    players = [];
    box.replaceChildren(...strums.map(card), button('+ Strumming pattern', () => edit(null), 'tag-add'));
  }
  draw();
  return { el: box, stop };
}

// ---------- Editor ----------

/**
 * Asks for a pattern in a pop-up.
 * @returns {Promise<object|null|undefined>} the pattern, null to remove it, undefined when closed
 */
export async function editStrum(modal, { pattern, tempo, time, sections = [], chordNotes }) {
  let player = null;
  const result = await modal(pattern ? 'Edit strumming pattern' : 'New strumming pattern', (box, close) => {
    let beats = pattern ? pattern.beats.map((b) => [...b]) : emptyBeats(time);
    let steps = [];

    const name = el('input', 'chord-input');
    name.value = pattern?.name || '';
    name.placeholder = 'Name, e.g. Verse';
    name.autocomplete = 'off';
    name.setAttribute('aria-label', 'Name');
    const names = el('div', 'chip-row');
    // "Verse 1" and "Verse 2" are offered once, as "Verse".
    const kinds = [...new Set(sections.map((s) => s.replace(/\s*\d+$/, '')))].slice(0, 8);
    for (const s of kinds) {
      names.append(button(s, () => {
        const have = name.value.split('/').map((x) => x.trim()).filter(Boolean);
        name.value = (have.includes(s) ? have.filter((x) => x !== s) : [...have, s]).join(' / ');
      }, 'pick-chip'));
    }

    const bpm = el('input', 'chord-input st-bpm-input');
    bpm.type = 'number';
    bpm.inputMode = 'numeric';
    bpm.value = pattern?.bpm || '';
    bpm.placeholder = String(tempo || DEFAULT_BPM);
    bpm.setAttribute('aria-label', 'Tempo in bpm');
    const typedBpm = () => (Number(bpm.value) > 0 ? clampBpm(Number(bpm.value)) : null);

    const grid = el('div');
    const divisions = el('div', 'segmented');
    const beatLabel = el('span', 'step-label');
    const fewer = button('−', () => { beats.pop(); draw(); });
    fewer.setAttribute('aria-label', 'Fewer beats');
    const more = button('+', () => { beats.push(Array(beats[beats.length - 1].length).fill(REST)); draw(); });
    more.setAttribute('aria-label', 'More beats');
    const save = button('Save', () => close({ name: name.value.trim(), bpm: typedBpm(), beats }), 'primary');

    function draw() {
      const drawn = drawPattern(beats, (b, i) => {
        beats[b][i] = nextStroke(beats[b][i], i);
        draw();
        // The step was drawn anew: keep keyboard focus on it.
        steps[beats.slice(0, b).reduce((n, x) => n + x.length, 0) + i].focus({ preventScroll: true });
      });
      steps = drawn.steps;
      grid.replaceChildren(drawn.el);
      divisions.replaceChildren(...DIVISIONS.map(([n, label]) => {
        const b = button(label, () => { beats = beats.map((x) => divideBeat(x, n)); draw(); });
        b.setAttribute('aria-pressed', String(beats.every((x) => x.length === n)));
        return b;
      }));
      beatLabel.textContent = beats.length + (beats.length === 1 ? ' beat' : ' beats');
      fewer.disabled = beats.length <= 1;
      more.disabled = beats.length >= MAX_BEATS;
      save.disabled = beats.flat().every((s) => s === REST);
    }

    const count = el('span', 'group');
    count.append(fewer, more);
    const beatRow = el('div', 'chip-row');
    beatRow.append(count, beatLabel);

    const presets = el('div', 'chip-row');
    presets.append(el('span', 'muted', 'Start from:'));
    for (const text of PRESETS) {
      const p = parseStrum(text).beats;
      const b = button('', () => { beats = p.map((x) => [...x]); draw(); }, 'pick-chip st-preset');
      b.append(...p.flat().map(strokeIcon));
      b.setAttribute('aria-label', p.flat().map((s) => STROKE_NAME[s]).join(', '));
      presets.append(b);
    }

    player = playButton({
      beats: () => beats,
      bpm: () => typedBpm() || tempo || DEFAULT_BPM,
      chordNotes,
      steps: () => steps,
    });
    const tempoRow = el('div', 'chip-row');
    tempoRow.append(player.el, bpm, el('span', 'muted', 'bpm'));

    const foot = el('div', 'modal-foot');
    if (pattern) foot.append(button('Remove', () => close(null), 'danger'));
    foot.append(el('span', 'spacer'), save);

    box.append(name);
    if (kinds.length) box.append(names);
    box.append(divisions, beatRow, el('div', 'muted', 'Tap a step to change it: down, up, muted or nothing.'), grid);
    if (!pattern) box.append(presets);
    box.append(tempoRow, foot);
    draw();
  });
  player?.stop();
  return result;
}
