import { nativeIdentity } from './native-harness.ts';

export const DISPATCHER_NAME = 'Dispatcher';

export const dispatcherResultHint = (id: string) => `\n\n[Starchoir Dispatcher request ${id}. Once you have the result, call dispatcher_result with this request ID as your last tool before your final reply. Use done for silent completion, answer for a short answer, or visit for details in this session. The dashboard delivers it after your turn.]`;
/** The Dispatcher is a Claude session with this name; the dashboard starts it on the coordinator's own machine. */
export const isDispatcher = (row: { localId: string; summary: { name?: string } }) => row.summary.name === DISPATCHER_NAME && nativeIdentity(row.localId)?.harness === 'claude';
