// Caches that are rebuilt from the coordinator or only help diagnostics. A full browser store gives them up
// before it refuses to save a draft or a queued message.
const DISPOSABLE = ['starchoir:weekly-history:', 'starchoir.liveness.', 'conning:weekly-history:', 'conning.liveness.', 'pirc:weekly-history:', 'pirc.liveness.'];
const LEGACY = [['conning.', 'starchoir.'], ['conning:', 'starchoir:'], ['conning-', 'starchoir-'], ['conning/', 'starchoir/'], ['pirc.', 'starchoir.'], ['pirc:', 'starchoir:'], ['pi-remote-', 'starchoir-'], ['pi-remote/', 'starchoir/']] as const;

/** Removes disposable caches and legacy copies that already have a new key. Returns how many keys went. */
export function reclaimStorage(storage: Storage) {
  let removed = 0;
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');
  for (const key of keys) {
    const legacy = LEGACY.find(([prefix]) => key.startsWith(prefix));
    const replaced = legacy && storage.getItem(legacy[1] + key.slice(legacy[0].length)) !== null;
    if (DISPOSABLE.some(prefix => key.startsWith(prefix)) || replaced) { storage.removeItem(key); removed++; }
  }
  return removed;
}
export const fullQuota = (error: unknown) => ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes((error as { name?: string })?.name ?? '');
