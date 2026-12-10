import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { starchoirCapabilities } from '../../protocol/src/tool-catalog.ts';
import { starchoirToolkit, registerPiTools } from '../../protocol/src/tool-runtime.ts';
import type { AgentClient } from './client.ts';

export function registerConversationRecords(pi: Pick<ExtensionAPI, 'registerTool'>, client: () => AgentClient | undefined) {
  registerPiTools(pi, starchoirToolkit(starchoirCapabilities({ records: (op, signal) => client()?.conversationRecords(op, signal) ?? Promise.resolve(undefined) }), { harness: 'pi' }));
}
