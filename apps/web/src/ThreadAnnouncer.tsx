import React from 'react';
import { conversationKey, threadTitle, type ThreadSession } from './threads.ts';
import { announceThrottle, dueAnnouncements, threadAnnouncements, type ThreadAnnounceState } from './thread-announce.ts';

/** The one polite live region for threads that are not on screen. `visible` holds the session ids of the conversations shown in a lane. */
export function ThreadAnnouncer<T extends ThreadSession>({ threads, kindOf, visible }: { threads: T[]; kindOf: (thread: T) => string; visible: string[] }) {
  const [text, setText] = React.useState('');
  const previous = React.useRef<Map<string, ThreadAnnounceState> | undefined>(undefined);
  const throttle = React.useRef(announceThrottle());
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const states: Array<[string, ThreadAnnounceState]> = threads.filter(thread => thread.thread).map(thread => [conversationKey(thread), {
    title: threadTitle(thread), kind: kindOf(thread), visible: visible.includes(thread.id), report: thread.thread!.report && !thread.thread!.report.seen ? thread.thread!.report.id : undefined,
    creator: thread.thread!.creator, createdAt: thread.thread!.createdAt,
  }]);
  const signature = JSON.stringify(states);
  React.useEffect(() => {
    const flush = (incoming: ReturnType<typeof threadAnnouncements>) => {
      const due = dueAnnouncements(throttle.current, incoming, Date.now());
      if (due.texts.length) setText(due.texts.join(' '));
      clearTimeout(timer.current);
      if (due.next !== undefined) timer.current = setTimeout(() => flush([]), due.next - Date.now());
    };
    const current = new Map(states);
    flush(threadAnnouncements(previous.current, current, Date.now()));
    previous.current = current;
  }, [signature]);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{text}</div>;
}
