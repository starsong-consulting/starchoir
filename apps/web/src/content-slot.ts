let active = 0;
const waiting: { signal: AbortSignal; grant: () => void; cancel: () => void }[] = [];
function acquire(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (active < 4) { active++; return Promise.resolve(); }
  if (waiting.length >= 500) return Promise.reject(new Error('Too many content requests.'));
  return new Promise((resolve, reject) => {
    const entry = { signal, grant: () => { signal.removeEventListener('abort', entry.cancel); active++; resolve(); }, cancel: () => { const index = waiting.indexOf(entry); if (index >= 0) waiting.splice(index, 1); reject(signal.reason); } };
    waiting.push(entry); signal.addEventListener('abort', entry.cancel, { once: true });
  });
}
export async function withContentSlot<T>(signal: AbortSignal, read: () => Promise<T>) {
  await acquire(signal);
  try { return await read(); }
  finally { active--; waiting.shift()?.grant(); }
}
