// Before the renames, browser storage keys started with conning. conning: conning- conning/ pirc. pirc: pi-remote- or pi-remote/. Each key moves once.
// main.tsx imports this module first, so the move happens before any other module reads storage.
const PREFIXES = [['conning.', 'starchoir.'], ['conning:', 'starchoir:'], ['conning-', 'starchoir-'], ['conning/', 'starchoir/'], ['pirc.', 'starchoir.'], ['pirc:', 'starchoir:'], ['pi-remote-', 'starchoir-'], ['pi-remote/', 'starchoir/']] as const;

function migrate(storage: Storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');
  for (const key of keys) {
    const prefix = PREFIXES.find(([legacy]) => key.startsWith(legacy));
    if (!prefix) continue;
    const next = prefix[1] + key.slice(prefix[0].length);
    try {
      const value = storage.getItem(key); storage.removeItem(key);
      // Remove first: a nearly full store has no room for a second copy. A failed move puts the value back.
      if (value !== null && storage.getItem(next) === null) try { storage.setItem(next, value); } catch { storage.setItem(key, value); }
    } catch { /* One key that cannot move does not stop the others. */ }
  }
}

for (const name of ['localStorage', 'sessionStorage'] as const) try { migrate(window[name]); } catch { /* Storage can be unavailable. */ }
