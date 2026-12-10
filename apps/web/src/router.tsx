import React, { useEffect, type MouseEvent, type ReactElement } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, type LinkProps } from 'react-router-dom';

/** The path names the main lane; `thread` names the session open in the child lane. */
export function sessionPath(machine: string, session = '', thread = '') {
  const open = session && thread ? `?thread=${encodeURIComponent(thread)}` : '';
  if (machine) return `/m/${encodeURIComponent(machine)}${session ? `/${encodeURIComponent(session)}` : ''}${open}`;
  return session ? `/s/${encodeURIComponent(session)}${open}` : '/';
}
/** The open thread named by a location search string. */
export function threadParam(search: string): string | undefined { return new URLSearchParams(search).get('thread') || undefined; }
function SessionRoutes({ children }: { children: ReactElement }) {
  const location = useLocation(); const navigate = useNavigate();
  useEffect(() => {
    const params = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
    if (params.has('session') || params.has('machine')) navigate(sessionPath(params.get('machine') ?? '', params.get('session') ?? ''), { replace: true });
  }, [location.hash, navigate]);
  return <Routes>
    <Route path="/" element={children} />
    <Route path="/s/:session" caseSensitive element={children} />
    <Route path="/m/:machine/:session?" caseSensitive element={children} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>;
}
export function SessionRouter({ children }: { children: ReactElement }) {
  return <BrowserRouter><SessionRoutes>{children}</SessionRoutes></BrowserRouter>;
}
export function SessionLink({ machine, session, thread, blocked, current, onNavigate, ...props }: Omit<LinkProps, 'to' | 'onClick'> & { machine: string; session: string; thread?: string; blocked: boolean; current?: boolean; onNavigate: () => void | false }) {
  const to = sessionPath(machine, session, thread);
  function click(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (blocked || onNavigate() === false) event.preventDefault();
  }
  return current === undefined ? <NavLink {...props} to={to} end caseSensitive onClick={click} />
    : <Link {...props} to={to} aria-current={current ? 'page' : undefined} onClick={click} />;
}
