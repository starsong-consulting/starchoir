import React from 'react';

interface Job { users: number; abort?: AbortController; start: () => void; busy: boolean; tag?: string; url?: string; versioned: boolean }
const jobs = new Map<string, Job>();
const listeners = new Map<string, Set<() => void>>();
const waiting = new Set<() => void>(); let active = 0;
const watched = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;
// Browsers open six connections per origin; HTTP/2 multiplexes more.
const CONCURRENT = 6;
// Decoded thumbnails outlive their tiles, so scrolling back, reopening a folder or
// switching conversations shows them at once. A URL with a version token (`v=`) names
// fixed content and is never fetched again; one without it is revalidated on each
// mount and when the window regains focus.
const RETAINED = 400;
const versionedUrl = (src: string) => /[?&]v=[0-9a-f]{32}(?:&|$)/.test(src);
function notify(src: string) { listeners.get(src)?.forEach(listener => listener()); }
export function useMountedThumbnail(src?: string) {
  const subscribe = React.useCallback((listener: () => void) => {
    if (!src) return () => {};
    const callbacks = listeners.get(src) ?? new Set(); callbacks.add(listener); listeners.set(src,callbacks);
    return () => { callbacks.delete(listener); if (!callbacks.size) listeners.delete(src); };
  }, [src]);
  return React.useSyncExternalStore(subscribe, () => src ? jobs.get(src)?.url : undefined, () => undefined);
}
function schedule(job: Job) {
  if (job.busy) return;
  if (active >= CONCURRENT) waiting.add(job.start); else job.start();
}
export function refreshThumbnails() { for (const job of jobs.values()) if (job.users && !job.versioned) schedule(job); }
function watch(node: Element, show: (visible: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') { show(true); return () => {}; }
  observer ??= new IntersectionObserver(rows => { for (const row of rows) watched.get(row.target)?.(row.isIntersecting); });
  watched.set(node, show); observer.observe(node);
  return () => { observer?.unobserve(node); watched.delete(node); if (!watched.size) { observer?.disconnect(); observer = undefined; } };
}
function drop(src: string) {
  const job = jobs.get(src); if (!job) return;
  waiting.delete(job.start); job.abort?.abort(); if (job.url) URL.revokeObjectURL(job.url);
  jobs.delete(src); notify(src); if (!jobs.size) window.removeEventListener('focus',refreshThumbnails);
}
function attach(src: string, mirror: boolean) {
  let job = jobs.get(src);
  if (job) { jobs.delete(src); jobs.set(src, job); }
  else {
    const current: Job = { users:0, busy:false, start, versioned: versionedUrl(src) };
    function clear() { if (current.url) URL.revokeObjectURL(current.url); current.url=undefined; current.tag=undefined; }
    async function fetchImage(abort: AbortController) {
      try {
        const response = await fetch(src, current.versioned ? {credentials:'same-origin', signal:abort.signal} : {cache:'no-cache', credentials:'same-origin', signal:abort.signal, ...(current.tag ? {headers:{'If-None-Match':current.tag}} : {})});
        if (response.status === 304 && current.url) return;
        if (!response.ok) throw Error('Thumbnail unavailable');
        const tag = response.headers.get('etag'); if (!tag) throw Error('Missing content hash');
        if (current.tag === tag) { await response.body?.cancel(); return; }
        const blob = await response.blob(); if (abort.signal.aborted) return;
        clear(); current.tag=tag; current.url=URL.createObjectURL(blob); notify(src);
      } catch { if (!abort.signal.aborted) { clear(); notify(src); } }
    }
    function start() {
      waiting.delete(start); active++; current.busy=true; const abort = new AbortController(); current.abort = abort;
      void fetchImage(abort).finally(() => { active--; current.busy=false; if (current.abort === abort) current.abort = undefined; waiting.values().next().value?.(); });
    }
    job=current; if (!jobs.size) window.addEventListener('focus',refreshThumbnails);
    jobs.set(src,job);
  }
  // The file list mirrors the source tile's live validation (including pending loads
  // and denials). Opening a preview doesn't issue a second batch of requests.
  job.users++; if (job.users===1 && !(job.versioned && job.url) || !mirror && job.users > 1 && !job.url) schedule(job);
  const owned = job;
  return () => {
    if (--owned.users) return;
    waiting.delete(owned.start);
    if (owned.busy) { owned.abort?.abort(); }
    if (!owned.url) { drop(src); return; }
    let idle = 0; for (const entry of jobs.values()) if (!entry.users) idle++;
    for (const [key, entry] of jobs) { if (idle <= RETAINED) break; if (!entry.users) { drop(key); idle--; } }
  };
}
// Without `src` (its version is still being looked up) the image keeps its place empty.
export function ContentThumbnail({src,mirror=false,...props}: React.ImgHTMLAttributes<HTMLImageElement> & {src?:string;mirror?:boolean}) {
  const ref = React.useRef<HTMLImageElement>(null); const url=useMountedThumbnail(src);
  React.useEffect(() => {
    if (!src) return;
    let release: (()=>void)|undefined;
    const stop = watch(ref.current!, shown => { if (shown) release ??= attach(src,mirror); else { release?.(); release=undefined; } });
    return () => { stop(); release?.(); };
  },[src,mirror]);
  return <img {...props} ref={ref} loading="eager" src={url} />;
}
