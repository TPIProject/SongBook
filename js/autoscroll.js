// Auto-scroll: a small floating control that scrolls the page at a steady
// speed while you play. The screen is kept on while it runs.

import { keepScreenOn } from './wakelock.js';

// Pixels per second for speeds 1 to 10.
export const SPEEDS = [6, 9, 12, 16, 21, 27, 35, 45, 58, 75];
export const DEFAULT_SPEED = 4;
export const SPEED_STEP = 0.5; // the slider moves in half steps

/** Pixels per second for a speed from 1 to 10, halves included. */
export function speedPx(n) {
  const x = Math.max(1, Math.min(SPEEDS.length, n)) - 1;
  const i = Math.floor(x);
  const f = x - i;
  return i + 1 < SPEEDS.length ? SPEEDS[i] + (SPEEDS[i + 1] - SPEEDS[i]) * f : SPEEDS[i];
}

const clampSpeed = (n) => Math.round(Math.max(1, Math.min(SPEEDS.length, Number(n) || DEFAULT_SPEED)) / SPEED_STEP) * SPEED_STEP;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/**
 * @param {{speed?: number, onSpeed?: (n: number) => void}} opts
 * @returns {{el: HTMLElement, stop: () => void, destroy: () => void}}
 */
export function autoScroller({ speed = DEFAULT_SPEED, onSpeed } = {}) {
  speed = clampSpeed(speed);
  let running = false;
  let raf = 0;
  let last = 0;
  let carry = 0;

  const box = el('div', 'autoscroll');
  const playBtn = el('button', 'as-play');
  const slower = el('button', 'as-step', '−');
  slower.setAttribute('aria-label', 'Scroll slower');
  const slider = el('input', 'as-slider');
  slider.type = 'range';
  slider.min = '1';
  slider.max = String(SPEEDS.length);
  slider.step = String(SPEED_STEP);
  slider.setAttribute('aria-label', 'Scroll speed');
  const label = el('span', 'as-speed');
  const faster = el('button', 'as-step', '+');
  faster.setAttribute('aria-label', 'Scroll faster');
  const speedBox = el('span', 'as-speed-box');
  speedBox.append(slower, slider, faster, label);
  box.append(speedBox, playBtn);

  const show = () => {
    playBtn.textContent = running ? '❚❚' : '▶';
    playBtn.setAttribute('aria-label', running ? 'Pause scrolling' : 'Start scrolling');
    box.classList.toggle('running', running);
    label.textContent = String(speed);
    label.title = 'Scroll speed ' + speed + ' of ' + SPEEDS.length;
    slider.value = String(speed);
  };

  const keepAwake = (on) => keepScreenOn('autoscroll', on);

  const tick = (t) => {
    if (!running) return;
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
    last = t;
    carry += speedPx(speed) * dt;
    const whole = Math.floor(carry);
    if (whole >= 1) {
      carry -= whole;
      const before = window.scrollY;
      window.scrollBy(0, whole);
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (atEnd && window.scrollY === before) { stop(); return; }
    }
    raf = requestAnimationFrame(tick);
  };

  function start() {
    running = true;
    last = 0;
    carry = 0;
    keepAwake(true);
    raf = requestAnimationFrame(tick);
    show();
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    keepAwake(false);
    show();
  }
  let saveTimer = 0;
  const setSpeed = (n) => {
    speed = clampSpeed(n);
    show();
    // Dragging the slider fires many times; save once it settles.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = 0; onSpeed?.(speed); }, 400);
  };

  playBtn.onclick = () => (running ? stop() : start());
  slower.onclick = () => setSpeed(speed - SPEED_STEP);
  faster.onclick = () => setSpeed(speed + SPEED_STEP);
  slider.oninput = () => setSpeed(slider.value);

  show();
  return {
    el: box,
    stop,
    destroy() {
      stop();
      if (saveTimer) { clearTimeout(saveTimer); onSpeed?.(speed); }
      box.remove();
    },
  };
}
