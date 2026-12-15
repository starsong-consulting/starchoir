self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
function notificationTarget(value) {
  const home = new URL('/', self.location.origin);
  try {
    if (typeof value !== 'string' || value.length > 2048) return home;
    const target = new URL(value, home);
    if (/^\/\?mail=(held|access|agent|permission)-[1-9]\d{0,15}$/.test(value)) return target;
    if (target.origin === home.origin && /^\/(?:s\/[A-Za-z0-9%_.~-]+|m\/[A-Za-z0-9%_.~-]+(?:\/[A-Za-z0-9%_.~-]+)?)?$/.test(target.pathname)) return new URL(target.pathname, home);
  } catch { /* dashboard */ }
  return home;
}
function dashboardRoute(value) {
  try {
    const url = new URL(value);
    if (url.origin !== self.location.origin || url.searchParams.has('preview-layout') || url.href.length > 2048 || !/^\/(?:s\/[^/]+|m\/[^/]+(?:\/[^/]+)?)?$/.test(url.pathname)) return;
    const parts = url.pathname.split('/');
    const session = parts[1] === 's' ? parts[2] : parts[1] === 'm' ? parts[3] : undefined;
    return { path: url.pathname, session: session ? decodeURIComponent(session) : undefined };
  } catch { /* Not a dashboard route. */ }
}
function askDashboard(client, path, type = 'starchoir-open-inline-session') {
  if (typeof client.postMessage !== 'function') return false;
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const finish = opened => { clearTimeout(timeout); port1.close(); resolve(opened); };
    const timeout = setTimeout(() => finish(false), 500);
    port1.onmessage = event => finish(event.data === true);
    try { client.postMessage({ type, path }, [port2]); }
    catch { port2.close(); finish(false); }
  });
}
async function dashboards() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
  return windows.filter(client => dashboardRoute(client.url)).sort((a, b) => Number(!!b.focused) - Number(!!a.focused) || Number(b.visibilityState === 'visible') - Number(a.visibilityState === 'visible'));
}
// URL matching misses splits and background tabs. Only the chosen window may change its selection.
async function existingPane(candidates, path) {
  const matches = await Promise.all(candidates.map(client => askDashboard(client, path, 'starchoir-has-pane')));
  for (const [i, client] of candidates.entries()) {
    if (!matches[i] || !await askDashboard(client, path, 'starchoir-select-pane')) continue;
    try { await client.focus(); return 'focused'; } catch { return 'selected'; }
  }
  return 'absent';
}
self.addEventListener('message', event => {
  if (event.data?.type !== 'starchoir-find-pane' || !event.ports[0] || !dashboardRoute(event.source?.url)) return;
  const target = notificationTarget(event.data.path);
  if (!dashboardRoute(target.href)?.session) return;
  event.waitUntil((async () => {
    const others = (await dashboards()).filter(client => client.id !== event.source.id);
    event.ports[0].postMessage(await existingPane(others, target.pathname));
  })());
});
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* generic alert */ }
  const target = notificationTarget(payload.url);
  const text = (value, fallback, max) => typeof value === 'string' ? value.slice(0, max) : fallback;
  event.waitUntil(self.registration.showNotification(text(payload.title, 'A session needs your input', 120), { body: text(payload.body, 'Open Starchoir to respond.', 240), tag: text(payload.tag, 'starchoir-action-required', 80), data: { url: target.pathname + target.search }, icon: '/icon.svg' }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = notificationTarget(event.notification.data?.url);
    if (target.searchParams.has('mail')) { await self.clients.openWindow(target.href); return; }
    const route = dashboardRoute(target.href);
    const candidates = await dashboards();
    if (route?.session && await existingPane(candidates, target.pathname) !== 'absent') return;
    const matching = candidates.filter(client => { const other = dashboardRoute(client.url); return route?.session ? other.session === route.session : other.path === target.pathname; });
    for (const client of matching.length ? matching : candidates.slice(0, 1)) {
      let focused = false;
      try { await client.focus(); focused = true; } catch { /* Navigation can still succeed if initial focus is denied. */ }
      if (focused && route?.session && await askDashboard(client, target.pathname)) return;
      try {
        const navigated = await client.navigate(target.href);
        if (navigated) {
          try { await navigated.focus(); focused = true; } catch { /* Keep a successful initial focus. */ }
          if (focused) return;
        }
      } catch { /* Closed or no longer navigable; try another matching tab. */ }
    }
    const opened = await self.clients.openWindow(target.href);
    if (opened) { try { await opened.focus(); } catch { /* opening already requested focus */ } }
  })());
});
