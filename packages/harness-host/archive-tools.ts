export type { ArchiveQuery } from '../protocol/src/tool-catalog.ts';
export const invalid = { kind: 'error', error: 'Invalid archive query.' } as const;
export const unavailable = { kind: 'error', error: 'Source snapshot unavailable.' } as const;
