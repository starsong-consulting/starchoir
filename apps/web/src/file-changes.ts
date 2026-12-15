import React from 'react';
import { sessionIdentity } from './session-link.ts';

/** A file a session's tools wrote or that it marked as changed. seq orders changes across the coordinator. */
export interface FileChange { seq: number; machine: string; localId: string; path: string }
export const FileChangesContext = React.createContext<readonly FileChange[]>([]);

/** The newest change number now: a preview loaded at this point treats only later changes as new. */
export function useLatestChange() {
  const changes = React.useContext(FileChangesContext);
  return changes.reduce((latest, change) => Math.max(latest, change.seq), 0);
}
/** Whether the session's conversation changed this file after the preview loaded at `since`. */
export function useFileChanged(session: string | undefined, path: string, since: number | undefined) {
  const changes = React.useContext(FileChangesContext);
  const id = session ? sessionIdentity(session) : undefined;
  return !!id && since !== undefined && changes.some(change => change.seq > since && change.machine === id.machine && change.localId === id.localId && change.path === path);
}
