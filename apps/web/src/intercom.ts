import type { ContentRow } from '../../../packages/protocol/src/index.ts';

type MessageRow = Extract<ContentRow, { kind: 'message' }>;
// Only strip a recognized envelope tied to the message's structured identity.
export function intercomBody(row: MessageRow): string {
  if (row.provenance?.source !== 'intercom' || !row.provenance.id) return row.text;
  const lines = row.text.split(/\r?\n/);
  if (!/^\*\*From .+\*\* \(.+\)$/.test(lines[0])) return row.text;
  let index = 1;
  while (lines[index] === '') index++;
  if (lines[index]?.startsWith('To reply, use the intercom tool: ')) {
    index++;
    while (lines[index] === '') index++;
  }
  const metadata = lines[index]; const id = `_id ${row.provenance.id}`;
  if (!(metadata === `${id}_` || metadata?.startsWith(`${id} · `) && metadata.endsWith('_')) || lines[index + 1] !== '') return row.text;
  return lines.slice(index + 2).join('\n');
}
