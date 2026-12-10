import { nativeIdentity } from './native-harness.ts';

export const DISPATCHER_NAME = 'Dispatcher';
/** The Dispatcher is a Claude session with this name; the dashboard starts it on the coordinator's own machine. */
export const isDispatcher = (row: { localId: string; summary: { name?: string } }) => row.summary.name === DISPATCHER_NAME && nativeIdentity(row.localId)?.harness === 'claude';
