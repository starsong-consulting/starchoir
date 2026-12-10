import { agyQuotaReset } from '../../../packages/protocol/src/agy-quota-notice.ts';
import type { ContentEntry } from '../../../packages/protocol/src/index.ts';

// A replay without an original timestamp cannot safely anchor a relative deadline.
export function agyQuotaNotice(rows?: readonly ContentEntry[]) {
  if (!rows) return;
  for (let i = rows.length - 1; i >= 0; i--) {
    const { row, history, at } = rows[i];
    if (row.kind !== 'message' || row.role !== 'assistant' || row.state !== 'complete' || row.truncated) continue;
    const original = row.messageAt ?? (history ? undefined : at);
    if (original === undefined) continue;
    const resetsAt = agyQuotaReset(row.text, original);
    if (resetsAt !== undefined) return { at: original, resetsAt };
  }
}
