import React from 'react';
import type { Summary } from '../../../packages/protocol/src/index.ts';
export function ContextUsage({ usage, confirmed }: { usage: Summary['context']; confirmed: boolean }) {
  const tokens = usage?.tokens; const percent = usage && tokens != null ? tokens / usage.contextWindow * 100 : undefined;
  const label = percent === undefined ? '?' : `${percent.toFixed(0)}%`;
  const level = percent === undefined ? 'unknown' : percent >= 90 ? 'high' : percent >= 75 ? 'medium' : 'low';
  const description = `${tokens?.toLocaleString() ?? '?'} / ${usage?.contextWindow.toLocaleString() ?? '?'} tokens context`;
  return <span className="context-usage" data-level={level} data-stale={!confirmed} aria-label={description} title={description}>{label}</span>;
}
