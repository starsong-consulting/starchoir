import { starchoirCapabilities, type ArchiveQuery, type IntercomBackend, type StarchoirToolBackends } from '../protocol/src/tool-catalog.ts';
import { nativeTools, starchoirToolkit } from '../protocol/src/tool-runtime.ts';
import type { RecordResult } from '../protocol/src/conversation-records.ts';
import type { PeerOperation, PeerResult } from '../protocol/src/peers.ts';
import type { WakeupClient } from '../pi-extension/src/wakeups.ts';
import type { HarnessKind } from '@starsong/agentic-toolkit/types';
import type { NativeHarness } from '../protocol/src/native-harness.ts';

export function nativeMessaging(options: Pick<StarchoirToolBackends, 'attention' | 'goals' | 'secret' | 'ask' | 'form' | 'focus' | 'workflows' | 'channels' | 'sessionMail'> & {
  active(): boolean;
  harness?: NativeHarness;
  exportFolder?: (action: 'add' | 'remove' | 'list', path?: string) => string[];
  records?: (operation: unknown) => Promise<RecordResult>;
  archive?: (query: ArchiveQuery) => unknown;
  peer?: (op: PeerOperation) => Promise<PeerResult>;
  intercom?: () => IntercomBackend | undefined;
  wakeups?: () => WakeupClient | undefined;
}) {
  const { active, harness = 'codex', peer, ...rest } = options;
  // The pinned toolkit types predate Vibe. Its runtime passes this caller label through to audit events.
  const label = harness === 'agy' ? 'antigravity' : harness as HarnessKind;
  return nativeTools(starchoirToolkit(starchoirCapabilities({ ...rest, ...(peer ? { peer: op => peer(op) } : {}) }), { harness: label }), active);
}
export type NativeMessaging = ReturnType<typeof nativeMessaging>;
