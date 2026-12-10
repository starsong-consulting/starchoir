import { randomUUID } from 'node:crypto';
import type { FakeAgent } from '../../packages/test-fixtures/fakes.ts';
import type { RecordOperation, RecordResult } from '../../packages/protocol/src/conversation-records.ts';
import type { RawData } from 'ws';

export const sampleCard = { key: 'task', kind: 'bretto_card', value: { workspaceId: 'team', boardId: 'work', cardId: 'synthetic-card' } } as const;
export const attach = { action: 'create', expectedRevision: 0, ...sampleCard } as const;
export const detached = { kind: 'records', revision: 0, records: [] };
export function recordRequest(agent: FakeAgent, operation: RecordOperation): Promise<RecordResult> {
  const id = randomUUID();
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => { agent.ws.off('message', read); reject(Error('No record response')); }, 3000);
    function read(data: RawData) {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'record_response' && frame.id === id) { clearTimeout(timer); agent.ws.off('message', read); resolve(frame.result); }
    }
    agent.ws.on('message', read);
    agent.send({ v: 1, type: 'record_request', id, operation });
  });
}
