import React from 'react';

const KEY = 'starchoir.notification.sound';
let audio: AudioContext | undefined;
export function soundEnabled() { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } }
export function setSoundEnabled(enabled: boolean) { try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch { /* The current tab still works without storage. */ } }
export async function unlockSound() {
  try { audio ??= new AudioContext(); if (audio.state === 'suspended') await audio.resume(); } catch { /* Audio is unavailable in this browser. */ }
}
export function playNotificationSound() {
  if (!audio || audio.state !== 'running') return;
  const oscillator = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
  oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(660, now); oscillator.frequency.setValueAtTime(880, now + 0.12);
  gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
  oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(now); oscillator.stop(now + 0.33);
}
export function useUnlockNotificationSound() {
  React.useEffect(() => {
    const unlock = () => { void unlockSound(); };
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
}
