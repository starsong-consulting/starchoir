// Command timestamps are checked against the coordinator clock, so they use the offset
// observed from inventory responses instead of the raw browser clock.
let offset = 0;
export function setServerClockOffset(value: number) { offset = Number.isFinite(value) ? value : 0; }
export function serverNow(at = Date.now()) { return at + offset; }
