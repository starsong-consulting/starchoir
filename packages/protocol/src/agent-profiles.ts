import { z } from 'zod';
import { threadHarness, threadModel, threadThinking } from './threads.ts';

export const workerRole = z.enum(['implementation', 'research', 'review']);
export type WorkerRole = z.infer<typeof workerRole>;
export const repoProfileKey = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const repoProfile = z.object({
  key: repoProfileKey, label: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(300).regex(/^[^\r\n]+$/),
  harness: threadHarness.optional(), model: threadModel.optional(), thinking: threadThinking.optional(),
  instructions: z.string().max(4096).optional(),
  mode: z.enum(['solo', 'ask', 'adaptive', 'orchestrator']).optional(), parallel: z.number().int().min(1).max(16).optional(),
}).strict();
export const repoProfilesFile = z.object({ profiles: z.array(repoProfile).max(32) }).strict().refine(value => new Set(value.profiles.map(p => p.key)).size === value.profiles.length, 'Profile keys must be unique.');
export const repoProfilesReport = z.discriminatedUnion('status', [
  z.object({ status: z.literal('missing') }).strict(),
  z.object({ status: z.literal('invalid'), error: z.string().max(500) }).strict(),
  z.object({ status: z.literal('ok'), profiles: z.array(repoProfile).max(32) }).strict(),
]);
export type RepoProfile = z.infer<typeof repoProfile>;
export type RepoProfilesReport = z.infer<typeof repoProfilesReport>;
export const repoSnapshot = repoProfile.extend({ source: z.literal('repository') });
export type RepoSnapshot = z.infer<typeof repoSnapshot>;
export function compileRepoProfile(p: RepoSnapshot): ProfileContext {
  const solo = !p.mode || p.mode === 'solo';
  const text = [`Repository profile: ${p.label}`, p.instructions, solo ? 'Work directly. Do not delegate.' : [
    p.mode === 'ask' ? 'Ask for explicit approval before delegating.' : p.mode === 'adaptive' ? 'Delegate only when splitting independent work helps. Do simple work yourself.' : 'Prefer delegating bounded implementation and research while retaining decisions and review.',
    `For authorized delegation use visible thread_create workers (mode=brief). Up to ${p.parallel ?? 4} in parallel. Respect higher-priority instructions and the current request.`,
  ].join('\n')].filter(Boolean).join('\n');
  return { text, compact: text, compactModels: [], solo };
}
const name = z.string().trim().min(1).max(64);
const instructions = z.string().max(4096);
const route = z.object({ harness: threadHarness, model: threadModel, thinking: threadThinking.optional(), profile: name }).strict();
const profile = z.object({ name, instructions, sets: z.array(name).max(24), mode: z.enum(['solo', 'ask', 'adaptive', 'orchestrator']), parallel: z.number().int().min(1).max(16) }).strict();
export const profileLibrary = z.object({
  profiles: z.array(profile).min(1).max(32), sets: z.array(z.object({ name, instructions }).strict()).max(24),
  routes: z.object({ implementation: route, research: route, review: route }).strict(),
  compactModels: z.array(threadModel).max(64),
}).strict().refine(lib => {
  const profiles = new Set(lib.profiles.map(p => p.name)), sets = new Set(lib.sets.map(s => s.name));
  return profiles.size === lib.profiles.length && sets.size === lib.sets.length && lib.profiles.every(p => p.sets.every(s => sets.has(s))) &&
    Object.values(lib.routes).every(r => lib.profiles.some(p => p.name === r.profile && p.mode === 'solo'));
}, 'Use unique names, existing instruction sets and solo profiles for workers.');
export type ProfileLibrary = z.infer<typeof profileLibrary>;
export const defaults: ProfileLibrary = {
  sets: [
    { name: 'Plan complex work', instructions: 'Handle small tasks directly. For complex work, identify the outcome, dependencies and acceptance checks before making changes.' },
    { name: 'Verify', instructions: 'Check the result against the request. Report what you verified and any concrete blocker.' },
    { name: 'Concise', instructions: 'Keep responses concise. Explain decisions that change the outcome.' },
  ],
  profiles: [
    { name: 'Tech Lead', mode: 'adaptive', parallel: 4, sets: ['Plan complex work', 'Verify', 'Concise'], instructions: 'Own architecture, integration and final delivery. Resolve interfaces before splitting work. Keep tightly coupled edits together.' },
    { name: 'Developer', mode: 'solo', parallel: 1, sets: ['Verify', 'Concise'], instructions: 'Implement the requested change directly. Stay within the assigned files and respect existing edits.' },
    { name: 'Researcher', mode: 'solo', parallel: 1, sets: ['Concise'], instructions: 'Investigate without edits. Cite sources and distinguish observations from hypotheses.' },
    { name: 'Reviewer', mode: 'solo', parallel: 1, sets: ['Concise'], instructions: 'Review independently without edits. Prioritize concrete defects and cite locations and evidence.' },
  ],
  routes: {
    implementation: { harness: 'pi', model: 'openai-codex/gpt-6.1-terra', profile: 'Developer' },
    research: { harness: 'pi', model: 'openai-codex/gpt-6.1-terra', profile: 'Researcher' },
    review: { harness: 'pi', model: 'openai-codex/gpt-6.3-astra', profile: 'Reviewer' },
  },
  compactModels: ['openai-codex/gpt-6.1-terra', 'openai/gpt-6.1-terra'],
};
export const profileContext = z.object({ text: z.string(), compact: z.string(), compactModels: z.array(threadModel), solo: z.boolean() }).strict();
export type ProfileContext = z.infer<typeof profileContext>;
export function effectiveProfile(context: ProfileContext | undefined, model?: string) {
  if (!context) return;
  if (!model || context.compactModels.includes(model)) return { text: context.compact, solo: true };
  return { text: context.text, solo: context.solo };
}
export function compileProfile(lib: ProfileLibrary, selected: string, worker?: WorkerRole): ProfileContext {
  const resolve = (key: string) => lib.profiles.find(p => p.name === key)!;
  const p = resolve(worker ? lib.routes[worker].profile : selected);
  function render(item: typeof p) {
    return [`Operator profile: ${item.name}`, ...item.sets.map(key => lib.sets.find(s => s.name === key)!.instructions), item.instructions,
      item.mode === 'solo' ? 'Work directly. Do not delegate.' : [
        item.mode === 'ask' ? 'Ask for explicit approval before delegating.' : item.mode === 'adaptive' ? 'Delegate only when splitting independent work helps. Do simple work yourself.' : 'Prefer delegating bounded implementation and research while retaining decisions and review.',
        `For authorized delegation use visible thread_create workers (mode=brief, role=implementation, research or review; omit model, thinking and harness). Up to ${item.parallel} in parallel. Give each a nonsecret task, owned paths, constraints and acceptance criteria. Avoid overlapping edits. Check thread_family for startup failures. Workers report back automatically. Integrate and verify their results.`,
        'Respect higher-priority instructions and the current request. This profile does not expand permissions.',
      ].join('\n'), worker && 'Return findings, changes and checks with thread_report(done=true). Do not publish or deploy.',
    ].filter(Boolean).join('\n');
  }
  const text = render(p), solo = p.mode === 'solo';
  return { text, solo, compact: solo ? text : render(resolve(lib.routes.implementation.profile)), compactModels: lib.compactModels };
}
