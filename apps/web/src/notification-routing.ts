type PaneResult = 'absent' | 'focused' | 'selected';

/** An in-page alert uses the same window selection as a push click, even without a push subscription. */
export function findNotificationPane(session: string): Promise<PaneResult> {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return Promise.resolve('absent');
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const finish = (result: PaneResult) => { clearTimeout(timeout); port1.close(); resolve(result); };
    const timeout = setTimeout(() => finish('absent'), 1500);
    port1.onmessage = ({ data }) => finish(data === 'focused' || data === 'selected' ? data : 'absent');
    try { worker.postMessage({ type: 'starchoir-find-pane', path: `/s/${encodeURIComponent(session)}` }, [port2]); }
    catch { port2.close(); finish('absent'); }
  });
}

export function dashboardMessage(event: MessageEvent, pane: (id: string, select: boolean) => boolean, open: (path: string) => boolean) {
  if (event.origin && event.origin !== window.location.origin || typeof event.data?.path !== 'string') return;
  const { type, path } = event.data;
  const match = path.length <= 2048 && /^\/(?:s\/|m\/[A-Za-z0-9%_.~-]+\/)([A-Za-z0-9%_.~-]+)$/.exec(path);
  if (!match) { event.ports[0]?.postMessage(false); return; }
  if (type === 'starchoir-has-pane' || type === 'starchoir-select-pane') {
    let id: string;
    try { id = decodeURIComponent(match[1]); } catch { event.ports[0]?.postMessage(false); return; }
    event.ports[0]?.postMessage(pane(id, type === 'starchoir-select-pane'));
  } else if (['starchoir-open-inline-session', 'conning-open-inline-session', 'pirc-open-inline-session', 'pi-open-session'].includes(type)) {
    const handled = open(path); event.ports[0]?.postMessage(handled);
  }
}
