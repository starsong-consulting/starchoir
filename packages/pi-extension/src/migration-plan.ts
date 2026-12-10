import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { isCustomType } from '../../protocol/src/messages.ts';
import { plannedMigrationPaths as selection } from '../../protocol/src/migration.ts';
export function migrationSelection(ctx: ExtensionContext): string[] | undefined {
  try {
    const entry = [...ctx.sessionManager.getBranch()].reverse().find(entry => entry.type === 'custom' && isCustomType(entry.customType, 'starchoir-migration-plan'));
    if (entry?.type === 'custom') { const parsed = selection.safeParse(entry.data); if (parsed.success) return parsed.data; }
  } catch { /* Session adapters may not expose extension entries. */ }
  return undefined;
}
export function migrationPlanTool(pi: ExtensionAPI, changed: () => void) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({
    name: 'migration_plan', label: 'Migration plan',
    description: 'Choose workspace paths for a user-approved cross-machine session migration. Saves a suggested selection for the dashboard; does not copy, launch or stop anything. Use relative files/directories, ["."] for the workspace, or [] for session history only. Choose only files needed on the destination; hidden regular files are included, while symlinks, dependencies and caches are excluded. The dashboard previews the selection and requires approval before transferring the full transcript and files.',
    parameters: Type.Object({ paths: Type.Array(Type.String({ minLength: 1, maxLength: 4096 })) }),
    execute: async (_id, params) => {
      const paths = selection.parse(params.paths);
      pi.appendEntry('starchoir-migration-plan', paths); changed();
      const details = { paths, status: 'planned', approval: 'dashboard' };
      return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
    },
  });
}
