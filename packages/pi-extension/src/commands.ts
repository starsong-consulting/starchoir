import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { slashDescriptor } from '../../protocol/src/index.ts';
export function slashCommands(pi: ExtensionAPI, ctx: ExtensionContext) {
  const commands = [
    ...(typeof ctx.compact === 'function' ? [{ name: 'compact', description: 'Compact conversation context', source: 'builtin' }] : []),
    { name: 'reload', description: 'Reload Pi extensions', source: 'builtin' },
    ...(typeof ctx.shutdown === 'function' ? [{ name: 'quit', description: 'Gracefully exit idle Pi; history is retained', source: 'builtin' }] : []),
    ...(typeof pi.getCommands === 'function' ? pi.getCommands().filter(command => !command.name.startsWith('starchoir-')).sort((a,b) => Number(b.name === 'goal') - Number(a.name === 'goal')) : []),
  ];
  const seen = new Set<string>(); const result: ReturnType<typeof slashDescriptor.parse>[] = [];
  for (const command of commands) {
    if (seen.has(command.name)) continue;
    const parsed = slashDescriptor.safeParse({ name: command.name, description: (command.description ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 96), source: command.source });
    if (!parsed.success) continue;
    seen.add(command.name); result.push(parsed.data);
  }
  return result;
}
