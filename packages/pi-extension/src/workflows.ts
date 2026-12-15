import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { starchoirCapabilities } from '../../protocol/src/tool-catalog.ts';
import { starchoirToolkit, registerPiTools } from '../../protocol/src/tool-runtime.ts';
import type { AgentClient } from './client.ts';

export function registerWorkflows(pi: Pick<ExtensionAPI, 'registerTool'>, client: () => AgentClient | undefined) {
  registerPiTools(pi, starchoirToolkit(starchoirCapabilities({ sessionMail: (op, signal) => client()?.sessionMail(op, signal) ?? Promise.resolve(undefined), workflows: (op, signal) => client()?.workflows(op, signal) ?? Promise.resolve(undefined), channels: (op, signal) => client()?.channels(op, signal) ?? Promise.resolve(undefined) }), { harness: 'pi' }));
}
