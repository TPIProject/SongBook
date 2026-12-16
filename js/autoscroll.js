// Auto-scroll: a small floating control that scrolls the page at a steady
// speed while you play. The screen is kept on while it runs.

// Pixels per second for speeds 1 to 10.
export const SPEEDS = [6, 9, 12, 16, 21, 27, 35, 45, 58, 75];
export const DEFAULT_SPEED = 4;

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
  speed = Math.max(1, Math.min(SPEEDS.length, speed || DEFAULT_SPEED));
  let running = false;
  let raf = 0;
  let last = 0;
  let carry = 0;
  let lock = null;

  const box = el('div', 'autoscroll');
  const playBtn = el('button', 'as-play');
  const slower = el('button', 'as-step', '−');
  slower.setAttribute('aria-label', 'Scroll slower');
  const label = el('span', 'as-speed');
  const faster = el('button', 'as-step', '+');
  faster.setAttribute('aria-label', 'Scroll faster');
  const speedBox = el('span', 'as-speed-box');
  speedBox.append(slower, label, faster);
  box.append(speedBox, playBtn);

  const show = () => {
    playBtn.textContent = running ? '❚❚' : '▶';
    playBtn.setAttribute('aria-label', running ? 'Pause scrolling' : 'Start scrolling');
    box.classList.toggle('running', running);
    label.textContent = String(speed);
    label.title = 'Scroll speed ' + speed + ' of ' + SPEEDS.length;
  };

  const keepAwake = async (on) => {
    try {
      if (on && !lock && navigator.wakeLock) lock = await navigator.wakeLock.request('screen');
      if (!on && lock) { await lock.release(); lock = null; }
    } catch { lock = null; }
  };

  const tick = (t) => {
    if (!running) return;
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
    last = t;
    carry += SPEEDS[speed - 1] * dt;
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
  const setSpeed = (n) => {
    speed = Math.max(1, Math.min(SPEEDS.length, n));
    show();
    onSpeed?.(speed);
  };

  playBtn.onclick = () => (running ? stop() : start());
  slower.onclick = () => setSpeed(speed - 1);
  faster.onclick = () => setSpeed(speed + 1);

  // The wake lock is dropped when the app goes to the background; take it again on return.
  const onVisible = () => { if (running && document.visibilityState === 'visible') keepAwake(true); };
  document.addEventListener('visibilitychange', onVisible);

  show();
  return {
    el: box,
    stop,
    destroy() {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
      box.remove();
    },
  };
}
