import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { SessionFiles } from './files.ts';

export function fileTools(pi: ExtensionAPI, currentFiles: () => SessionFiles | undefined) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({
    name: 'export_folder', label: 'Export folder',
    description: 'Allow dashboard browsing and downloads from an output folder in this conversation only. After adding, share it with a Markdown link to the absolute folder path ending in /; its contents do not enter the model context. Use for folders the user intends to share. Grants survive reconnects and reloads, but are not inherited by new or forked conversations. Use action list to inspect grants or remove to revoke one. Does not copy files. Links are followed only when their target stays inside an approved folder; private agent state stays unavailable. Requires session file sharing.',
    parameters: Type.Object({ action: Type.Optional(Type.Union([Type.Literal('add'), Type.Literal('remove'), Type.Literal('list')])), path: Type.Optional(Type.String({ minLength: 1, maxLength: 4096, description: 'Folder path on the Pi host, absolute or relative to the session working directory. Required for add/remove.' })) }),
    execute: async (_id, params, signal, _update, ctx) => {
      try {
        if (signal?.aborted) throw new Error('Export cancelled.');
        const files = currentFiles();
        if (!files || ctx.mode !== 'tui' || files.localId !== ctx.sessionManager.getSessionId()) throw new Error('File sharing is unavailable for this session.');
        const action = params.action ?? 'add';
        if (action !== 'list' && !params.path) throw new Error('A folder path is required.');
        const directories = action === 'list' ? files.listExports() : files.exportFolder(params.path!, action === 'remove');
        const details = { action, directories };
        return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
      } catch (error) {
        return { content: [{ type: 'text', text: (error as Error).message }], details: { error: 'denied' }, isError: true };
      }
    },
  });
}
