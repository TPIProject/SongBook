// Keeps the screen on while at least one reason asks for it
// (auto-scroll running, or the "Screen on" switch).

const reasons = new Set();
let lock = null;
let pending = null;

export function wakeLockSupported() {
  return 'wakeLock' in navigator;
}

async function sync() {
  const want = reasons.size > 0 && document.visibilityState === 'visible';
  try {
    if (want && !lock && wakeLockSupported()) {
      if (!pending) pending = navigator.wakeLock.request('screen');
      const l = await pending;
      pending = null;
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
      if (!reasons.size) sync(); // turned off while waiting
    } else if (!want && lock) {
      const l = lock;
      lock = null;
      await l.release();
    }
  } catch {
    pending = null;
    lock = null;
  }
}

export function keepScreenOn(reason, on) {
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  sync();
}

// The browser drops the lock when the app goes to the background; take it again on return.
document.addEventListener('visibilitychange', sync);
