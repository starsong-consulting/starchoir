import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { slashDescriptor } from '../../../packages/protocol/src/index.ts';
import type { z } from 'zod';
import { Chip } from './CommandControls.tsx';
/** Commands the dashboard handles itself; they never reach the harness. */
export const DASHBOARD_COMMANDS = [{ name: 'thread', description: 'Start a thread from a brief', source: 'Starchoir' }] as const;
/** The brief of a `/thread [brief]` command ('' without one), or undefined when the text is something else. */
export function parseThreadCommand(text: string) {
  const match = /^\/thread(?:\s+([\s\S]*))?$/.exec(text.trim());
  return match ? (match[1] ?? '').trim() : undefined;
}
export interface SlashCommandsHandle { keyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean; }
export const SlashCommands = forwardRef<SlashCommandsHandle, { commands: z.infer<typeof slashDescriptor>[]; dashboard?: boolean; ready: boolean; text: string; choose: (text: string) => void }>(function SlashCommands({ commands: harnessCommands, dashboard = false, ready, text, choose }, ref) {
  const commands: { name: string; description: string; source: string }[] = dashboard ? [...DASHBOARD_COMMANDS, ...harnessCommands.filter(command => !DASHBOARD_COMMANDS.some(own => own.name === command.name))] : harnessCommands;
  const [selection, setSelection] = useState({ text: '', index: 0 });
  const [dismissed, setDismissed] = useState<string>();
  useEffect(() => { if (dismissed !== text) setDismissed(undefined); }, [text, dismissed]);
  const matches = commands.filter(command => command.name.toLowerCase().startsWith(text.slice(1).toLowerCase()));
  const visible = /^\/[^\s]*$/.test(text) && dismissed !== text;
  const index = selection.text === text ? Math.min(selection.index, Math.max(0, matches.length - 1)) : 0;
  const select = (name: string) => { choose(`/${name}`); setDismissed(`/${name}`); };
  useImperativeHandle(ref, () => ({ keyDown: event => {
    if (!visible || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') { setDismissed(text); return true; }
    if (matches.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      setSelection({ text, index: (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length }); return true;
    }
    if (matches.length && (event.key === 'Tab' || event.key === 'Enter' && !event.shiftKey && !commands.some(command => text === `/${command.name}`))) { select(matches[index].name); return true; }
    return false;
  } }));
  if (!visible) return null;
  return <div className="slash-suggestions" aria-label="Slash commands"><div role="listbox" aria-label="Available slash commands">{matches.map((command, item) => <button type="button" role="option" key={command.name} aria-selected={item === index} onMouseDown={event => event.preventDefault()} onClick={() => select(command.name)}><strong>/{command.name}</strong>{command.source === 'Starchoir' && <Chip>Starchoir</Chip>}<small>{command.description || command.source}</small></button>)}</div>{!matches.length && <p>No matching commands.</p>}{!ready && <p>Commands require connected, idle Pi with no pending work.</p>}</div>;
});
