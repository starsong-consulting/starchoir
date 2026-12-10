export const DATA_SAVER_KEY = 'starchoir-data-saver';
export function readDataSaver(storage: Storage, saveData = false) {
  try { const value = storage.getItem(DATA_SAVER_KEY); return value === 'on' ? true : value === 'off' ? false : saveData; } catch { return saveData; }
}
export function writeDataSaver(storage: Storage, enabled: boolean) { try { storage.setItem(DATA_SAVER_KEY, enabled ? 'on' : 'off'); } catch { /* The current tab still uses the selected setting. */ } }
