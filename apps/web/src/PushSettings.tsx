import { CommandButton, DialogCopy, DialogActions, Select } from './CommandControls.tsx';
import { FooterSection } from './FooterSection.tsx';
import React from 'react';
import { playNotificationSound, setSoundEnabled, soundEnabled, unlockSound } from './notification-sound.ts';
type Privacy = 'generic' | 'name' | 'preview';
async function request(path: string, data?: unknown) {
  const response = await fetch(`/api/push${path}`, { method: data === undefined ? 'GET' : 'POST', headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), credentials: 'same-origin', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('Could not save notification settings. Check browser permissions and the coordinator connection.'); return response.json();
}
export async function disablePush() {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration('/'); const subscription = await registration?.pushManager.getSubscription();
  await request('/unsubscribe', subscription ? { endpoint: subscription.endpoint } : {});
  if (subscription) await subscription.unsubscribe();
}
export function PushSettings({ agentMail = false }: { agentMail?: boolean }) {
  const [mail, setMail] = React.useState(false);
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof Notification !== 'undefined' && typeof PushManager !== 'undefined';
  const privacyEdited = React.useRef(false);
  const [sound, setSound] = React.useState(soundEnabled);
  const [enabled, setEnabled] = React.useState(false); const [privacy, setPrivacy] = React.useState<Privacy>('preview'); const [finished, setFinished] = React.useState(false); const [channels, setChannels] = React.useState(false); const [busy, setBusy] = React.useState(false); const [notice, setNotice] = React.useState('');
  React.useEffect(() => { if (!supported) return; let alive = true; void (async () => { const registration = await navigator.serviceWorker.getRegistration('/'); if (registration?.update) void registration.update().catch(() => {}); const subscription = await registration?.pushManager.getSubscription(); return subscription ? request('/restore', { subscription: subscription.toJSON() }) : request(''); })().then(config => { if (alive) { setEnabled(config.enabled); if (!privacyEdited.current) { setPrivacy(config.privacy ?? 'preview'); setFinished(!!config.finished); setChannels(!!config.channels); setMail(!!config.mail); } } }).catch(() => {}); return () => { alive = false; }; }, [supported]);
  async function enable() {
    if (!supported || busy) return; setBusy(true); setNotice('');
    try {
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them in browser settings.');
      const config = await request('');
      await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }); const registration = await navigator.serviceWorker.ready;
      const raw = atob(config.publicKey.replace(/-/g, '+').replace(/_/g, '/'));
      const key = Uint8Array.from(raw, char => char.charCodeAt(0));
      const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await request('/subscribe', { subscription: subscription.toJSON(), privacy, finished, channels, mail }); setEnabled(true); setNotice('Notifications enabled.');
    } catch (error) { setNotice((error as Error).message); } finally { setBusy(false); }
  }
  return <FooterSection className="push-settings"><summary>Notifications</summary><DialogCopy>Play a sound for in-page attention alerts, including runs of at least two minutes. Background alerts use your device notification settings.</DialogCopy><label className="remember-session"><input type="checkbox" checked={sound} onChange={event => { const enabled = event.target.checked; setSound(enabled); setSoundEnabled(enabled); if (enabled) void unlockSound(); }} />Notification sounds</label> <CommandButton onClick={() => void unlockSound().then(playNotificationSound)}>Test sound</CommandButton>{!supported ? <p>Web push is unavailable here. On iPhone/iPad, install Starchoir on the Home Screen and open it there.</p> : <><DialogCopy>Get notified when a session needs your input, even with this tab closed. While a Starchoir tab is in front, alerts appear in the page instead. Choose what can appear on your lock screen.</DialogCopy><div className="command-form-field"><span className="command-form-label" aria-hidden="true">Notification content</span><Select aria-label="Notification content" value={privacy} disabled={busy} onChange={event => { privacyEdited.current = true; setPrivacy(event.target.value as Privacy); }}><option value="generic">Generic alert</option><option value="name">Session name</option><option value="preview">Question preview</option></Select></div><label className="remember-session"><input type="checkbox" checked={finished} disabled={busy} onChange={event => { privacyEdited.current = true; setFinished(event.target.checked); }} />Also when a run of two minutes or more finishes</label><label className="remember-session"><input type="checkbox" checked={channels} disabled={busy} onChange={event => { privacyEdited.current = true; setChannels(event.target.checked); }} />Also when no session takes a critical channel event</label>{agentMail && <label className="remember-session"><input type="checkbox" checked={mail} disabled={busy} onChange={event => { privacyEdited.current = true; setMail(event.target.checked); }} />Agent Mail approvals, even with a dashboard open. No message content.</label>}<DialogActions><CommandButton variant="primary" disabled={busy} onClick={() => void enable()}>{enabled ? 'Save notification settings' : 'Enable push notifications'}</CommandButton>{enabled && <><CommandButton disabled={busy} onClick={async () => { setBusy(true); try { await disablePush(); setEnabled(false); setNotice('Notifications disabled for this browser.'); } catch (error) { setNotice((error as Error).message); } finally { setBusy(false); } }}>Disable push notifications</CommandButton><CommandButton disabled={busy} onClick={async () => { try { await request('/test', {}); setNotice('Test alert requested. Check your device notifications.'); } catch (error) { setNotice((error as Error).message); } }}>Send test alert</CommandButton></>}</DialogActions></>}{notice && <p role="status">{notice}</p>}</FooterSection>;
}
