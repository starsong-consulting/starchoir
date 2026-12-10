import type { Command, Outcome } from '../../protocol/src/index.ts';

export type ManagedRpcHost = (frame: Command) => Outcome;
const controls = new Set(['prompt', 'steer', 'follow_up', 'abort', 'cancel_tools', 'rename', 'model', 'thinking', 'compact', 'detach']);
export function remoteModeAllowed(mode: string, managed: boolean) {
  return mode === 'tui' || mode === 'rpc' && managed;
}
export function managedControlAllowed(kind: string) { return controls.has(kind); }
export function managedInput(frame: Command, host: ManagedRpcHost | undefined): Outcome | undefined {
  if (!['prompt', 'steer', 'follow_up'].includes(frame.control.kind)) return undefined;
  if (!host) return 'rejected_scope';
  return host(frame);
}
