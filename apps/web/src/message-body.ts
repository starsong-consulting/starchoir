import React from 'react';
import { bodyPage } from '../../../packages/protocol/src/message-body.ts';
import type { ContentRow } from '../../../packages/protocol/src/index.ts';
import { withContentSlot } from './content-slot.ts';
import { fetchJsonResponse } from './network.ts';

type ReadBuffer = { text: string; used: boolean; visible: number };
/** Working text keyed by exact session/row/version, separate from capture snapshots. */
export class MessageReaders {
  private buffers = new Map<string, ReadBuffer>();
  open(key: string, prefix: string) {
    const buffer = this.buffers.get(key) ?? { text: prefix, used: false, visible: prefix.length };
    this.buffers.delete(key); this.buffers.set(key, buffer); buffer.used = true; return buffer;
  }
  release(buffer: ReadBuffer) {
    buffer.used = false;
    let bytes = 0;
    for (const [key, item] of [...this.buffers].reverse()) {
      if (item.used) continue;
      bytes += item.text.length * 2;
      if (bytes > 8 * 1024 * 1024) this.buffers.delete(key);
    }
  }
}
export const ReaderContext = React.createContext<MessageReaders | undefined>(undefined);

export function useMessageBody(session: string, row: ContentRow, online: boolean, completeOnly = false) {
  const readers = React.useContext(ReaderContext);
  const prefix = row.kind === 'message' ? row.text : '';
  const body = row.kind === 'message' && row.body;
  const version = body ? body.version : undefined, length = body ? body.length : 0;
  const key = `${session}/${row.id}/${version}`;
  const buffer = React.useMemo(() => version ? readers?.open(key, prefix) ?? { text: prefix, used: true, visible: prefix.length } : undefined, [readers, key, version, prefix]);
  React.useEffect(() => () => { if (buffer) readers?.release(buffer); }, [readers, buffer]);
  const target = React.useRef(length); target.current = length;
  const wake = React.useRef<(() => void) | undefined>(undefined);
  const [, paint] = React.useReducer(n => n + 1, 0);
  const [failed, setFailed] = React.useState(false);
  // The host evicted this body or restarted; retrying cannot bring it back.
  const [gone, setGone] = React.useState(false);
  React.useEffect(() => { setGone(false); }, [key]);
  React.useEffect(() => {
    if (!online || !buffer || !version || gone) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>; let lastPaint = 0; let running = false;
    const read = async () => {
      if (running) return;
      running = true; clearTimeout(timer);
      try {
        while (buffer.text.length < target.current) {
          const offset = buffer.text.length;
          const query = new URLSearchParams({ session, rowId: row.id, version, offset: String(offset) });
          const { response, value } = await withContentSlot(controller.signal, () => fetchJsonResponse(`/api/message-body?${query}`, { credentials: 'same-origin' }, controller.signal));
          if (response.status === 410) { setGone(true); return; }
          if (!response.ok) throw Error();
          const page = bodyPage.parse(value);
          if (controller.signal.aborted) return;
          if (page.offset !== offset || page.version !== version || page.rowId !== row.id) throw Error();
          buffer.text += page.text;
          if (!completeOnly && Date.now() - lastPaint >= 100 || buffer.text.length >= target.current) { lastPaint = Date.now(); paint(); }
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) { setFailed(true); timer = setTimeout(read, 2000); }
      } finally { running = false; }
    };
    wake.current = read; void read();
    return () => { wake.current = undefined; controller.abort(); clearTimeout(timer); };
  }, [buffer, session, row.id, version, online, completeOnly, gone]);
  React.useEffect(() => { wake.current?.(); }, [length]);
  if (buffer && (!completeOnly || buffer.text.length >= length)) buffer.visible = buffer.text.length;
  const text = buffer ? buffer.text.slice(0, buffer.visible) : prefix;
  const notice = buffer && text.length < length ? gone ? 'Partial message. The host no longer holds the rest of this message.' : !online ? 'Partial message. The remaining text will load when the host reconnects.' : failed ? 'Waiting for message text from the host. Retrying…' : 'Loading message text…' : undefined;
  return { text, notice };
}

/** Complete text of a message row, read page by page from its host. */
export async function fullMessageText(session: string, row: Extract<ContentRow, { kind: 'message' }>) {
  let text = row.text;
  while (row.body && text.length < row.body.length) {
    const query = new URLSearchParams({ session, rowId: row.id, version: row.body.version, offset: String(text.length) });
    const { response, value } = await fetchJsonResponse(`/api/message-body?${query}`, { credentials: 'same-origin' }, AbortSignal.timeout(20_000));
    const page = bodyPage.parse(value);
    if (!response.ok || page.offset !== text.length || page.version !== row.body.version || page.rowId !== row.id || !page.text) throw Error('Message text unavailable');
    text += page.text;
  }
  return text;
}
