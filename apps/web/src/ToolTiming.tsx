import React from 'react';
import { toolArguments } from './ToolDetails.tsx';
const Clock = React.createContext<number | undefined>(undefined);
export function ToolClock({ active, offset = 0, children }: { active: boolean; offset?: number; children: React.ReactNode }) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return <Clock.Provider value={active ? now + offset : undefined}>{children}</Clock.Provider>;
}
export function elapsedDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m ${seconds % 60}s`;
}
export function toolTimeout(name: string, input: string): string | undefined {
  const args = toolArguments(input);
  if (!args) return;
  const key = ['timeoutMs', 'timeout_ms', 'timeoutMilliseconds', 'timeoutSeconds', 'timeout_seconds', 'timeout_s', 'timeout'].find(key => args[key] !== undefined && args[key] !== null);
  if (!key) return;
  const value = args[key];
  const explicit = typeof value === 'string' ? value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|seconds?|m|minutes?|h|hours?)$/i) : null;
  const number = explicit ? Number(explicit[1]) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(number) || number <= 0 || number > Number.MAX_SAFE_INTEGER / 3_600_000) return;
  const unit = explicit?.[2].toLowerCase();
  // A bare `timeout`: Pi's bash counts seconds; Claude Code's tools (capitalized names, e.g. Bash) count milliseconds.
  const tool = name.split('.').at(-1) ?? '';
  const scale = unit ? unit === 'ms' ? 1 : unit.startsWith('s') ? 1000 : unit.startsWith('m') ? 60_000 : 3_600_000 : /ms$|milliseconds$/i.test(key) ? 1 : key !== 'timeout' || tool === 'bash' ? 1000 : /^[A-Z]/.test(tool) ? 1 : undefined;
  // A number without a known unit says nothing useful; leave it out.
  if (scale === undefined) return undefined;
  const ms = number * scale;
  return ms < 1000 ? `${ms}ms` : elapsedDuration(ms).replace(/ 0s$/, '').replace(/ 0m$/, '');
}
export function ToolTiming({ at, running, durationMs, timeout, oldest = false }: { at: number; running: boolean; durationMs?: number; timeout?: string; oldest?: boolean }) {
  const now = React.useContext(Clock);
  const elapsed = running && now !== undefined ? `~${elapsedDuration(Math.max(0, now - at))}` : durationMs === undefined ? undefined : durationMs < 1000 ? `${durationMs}ms` : durationMs < 60_000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs === 86_400_000 ? 'over ' : ''}${elapsedDuration(durationMs)}`;
  if (!elapsed && !timeout) return null;
  return <span className="tool-timing">{elapsed && <span title={running ? 'Elapsed time' : 'Tool duration'}> · {oldest ? 'oldest ' : ''}{elapsed}</span>}{timeout && <span title="Timeout"> · timeout {timeout}</span>}</span>;
}
