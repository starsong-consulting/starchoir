/** File modification time: clock time today, day and time this year, a short date before that. */
export function fileTime(at: number, now = Date.now()) {
  const date = new Date(at), today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (date.getFullYear() === today.getFullYear()) return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}
export const fileTimeTitle = (at: number) => `Modified ${new Date(at).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' })}`;
