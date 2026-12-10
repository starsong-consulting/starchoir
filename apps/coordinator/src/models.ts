import { MAX_CATALOG_BYTES, MAX_CATALOG_MODELS, type modelCatalogFrame } from '../../../packages/protocol/src/index.ts';
import type { z } from 'zod';

type Frame = z.infer<typeof modelCatalogFrame>;
interface Transfer { revision: string; models: string[]; bytes: number; omitted: number; }
interface Entry { current?: Transfer; pending?: Transfer; }
export class ModelCatalogStore {
  private entries = new Map<string, Entry>();
  private bytes = 0;
  constructor(private maxBytes = 8 * 1024 * 1024) {}
  get(session: string) {
    const entry = this.entries.get(session);
    if (entry) { this.entries.delete(session); this.entries.set(session, entry); }
    return entry?.current;
  }
  apply(session: string, frame: Frame) {
    const entry = this.entries.get(session) ?? {};
    if (frame.offset === 0) {
      this.bytes -= entry.pending?.bytes ?? 0;
      entry.pending = { revision: frame.revision, models: [], bytes: 0, omitted: frame.omitted };
    }
    const transfer = entry.pending;
    if (!transfer || transfer.revision !== frame.revision || transfer.models.length !== frame.offset || transfer.omitted !== frame.omitted || !frame.complete && !frame.models.length) throw new Error('Invalid model catalog sequence');
    const bytes = Buffer.byteLength(JSON.stringify(frame.models));
    if (transfer.models.length + frame.models.length > MAX_CATALOG_MODELS || transfer.bytes + bytes > MAX_CATALOG_BYTES) throw new Error('Model catalog exceeds bounds');
    transfer.models.push(...frame.models); transfer.bytes += bytes; this.bytes += bytes;
    if (frame.complete) { this.bytes -= entry.current?.bytes ?? 0; entry.current = transfer; entry.pending = undefined; }
    this.entries.delete(session); this.entries.set(session, entry);
    while (this.bytes > this.maxBytes) this.delete(this.entries.keys().next().value!);
  }
  delete(session: string) { const entry = this.entries.get(session); this.bytes -= (entry?.current?.bytes ?? 0) + (entry?.pending?.bytes ?? 0); this.entries.delete(session); }
}
