import { z } from 'zod';

export const nativeHarness = z.enum(['codex', 'agy', 'claude', 'gemini', 'vibe']);
export type NativeHarness = z.infer<typeof nativeHarness>;
export const nativeSessionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/);
const claudeId = z.string().uuid();
// Called for every session on every dashboard render; a localId's identity never changes, so it is parsed once.
const identities = new Map<string, { harness: NativeHarness; id: string } | null>();
export function nativeIdentity(localId: string) {
  const known = identities.get(localId);
  if (known !== undefined) return known ?? undefined;
  const [kind, id, ...extra] = localId.split(':');
  const harness = nativeHarness.safeParse(kind);
  const found = harness.success && (kind === 'claude' ? claudeId : nativeSessionId).safeParse(id).success && !extra.length ? { harness: harness.data, id } : null;
  if (identities.size > 20_000) identities.clear();
  identities.set(localId, found);
  return found ?? undefined;
}
export const launchIdentity = z.string().refine(id => /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id) || !!nativeIdentity(id));

export function supportsHarnessHandoff(from: NativeHarness | 'pi', to: NativeHarness | 'pi') {
  return from !== to;
}

// Codex and Claude Code accept input for the active turn; Antigravity only takes whole prompts.
export function supportsNativeSteer(kind?: NativeHarness) { return kind === 'codex' || kind === 'claude'; }

export function harnessLabel(kind?: NativeHarness) {
  return kind === 'claude' ? 'Claude Code' : kind === 'codex' ? 'Codex' : kind === 'agy' ? 'Antigravity' : kind === 'gemini' ? 'Gemini CLI' : kind === 'vibe' ? 'Mistral Vibe' : 'Pi';
}
// Harnesses bridged through the Agent Client Protocol share turn, file and receipt behavior.
export function acpHarness(kind?: NativeHarness | 'pi') {
  return kind === 'agy' || kind === 'gemini' || kind === 'vibe';
}
// advancedControls covers native model/rename too; only Pi has extensions to reload.
export function supportsExtensionReload(localId: string, advancedControls?: boolean) {
  return !!advancedControls && !nativeIdentity(localId);
}
// Native bridges advertise compaction in their lifecycle when the CLI exposes it.
export function supportsCompaction(localId: string, advancedControls?: boolean, lifecycle?: { compact?: boolean }) {
  return !!advancedControls && (!nativeIdentity(localId) || lifecycle?.compact === true);
}
