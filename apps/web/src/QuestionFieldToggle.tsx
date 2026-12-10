import React from 'react';

export function QuestionFieldToggle({ kind, index, open, value, toggle }: {
  kind: 'answer' | 'note'; index?: number; open: boolean; value?: string; toggle: () => void;
}) {
  const global = index === undefined;
  const label = kind === 'answer' ? `Custom answer for question ${index! + 1}` : global ? 'Global note' : `Note for question ${index + 1}`;
  return <button type="button" className={global ? 'question-global-note' : undefined} aria-label={label}
    title={kind === 'answer' ? 'Custom answer' : global ? 'Note for all answers' : 'Note for this answer'}
    aria-expanded={open} data-filled={!!value?.trim()} onClick={toggle}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d={kind === 'answer' ? 'm16 3 5 5-12 12-6 1 1-6Z M14 5l5 5' : 'M4 4h16v12H9l-5 4V4Z M8 8h8M8 12h5'} /></svg>
  </button>;
}
