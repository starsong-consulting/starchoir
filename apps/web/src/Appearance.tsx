import { Segmented } from './CommandControls.tsx';
import React from 'react';

type Mode = 'system' | 'dark' | 'light';
const key = 'starchoir.appearance';
function preferred(): Mode {
  try { const value = window.localStorage.getItem(key); if (value === 'dark' || value === 'light') return value; } catch { /* Storage is optional. */ }
  return 'system';
}
let mode: Mode = 'system';
const changed = new EventTarget();
function apply() {
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#171d24' : '#2f5be6');
  changed.dispatchEvent(new Event('change'));
}
export function initializeAppearance() {
  mode = preferred(); apply();
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', apply);
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) { mode = preferred(); apply(); } });
}
function subscribe(fn: () => void) { changed.addEventListener('change',fn); return () => changed.removeEventListener('change',fn); }
export function Appearance() {
  const current = React.useSyncExternalStore<Mode>(subscribe, () => mode, () => 'system');
  return <div className="appearance-setting"><span>Theme</span><Segmented label="Appearance" value={current} onChange={value => { mode = value; try { window.localStorage.setItem(key,mode); } catch { /* Keep the choice for this tab. */ } apply(); }}
    options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></div>;
}
