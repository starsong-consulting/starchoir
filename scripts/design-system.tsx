import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Callout, CommandButton, Field, CommandInput, Segmented, Chip } from '../apps/web/src/CommandControls.tsx';
import { Facts, Section, Outcome, RecordRow, DataTable, type Tone } from '../apps/web/src/DesignSystem.tsx';
import { useAgentMail } from '../apps/web/src/AgentMail.tsx';

const now = Date.now();
const time = (seconds: number) => new Date(now - seconds * 1000).toISOString();
const pending = [
  { id: 1, kind: 'held', agent: 'Studio', account: 'work', created_at: time(95), subject: 'Print proof for Friday', reason: 'External recipient', recipient: 'print@example.org' },
  { id: 2, kind: 'access', agent: 'Research', account: 'work', created_at: time(240), reason: 'Check the notes in your draft.' },
];
const activity = ['send', 'search', 'search', 'search', 'draft_read', 'read'].map((operation, i) => ({
  id: 6 - i, ts: time(95 + i * 10), operation, outcome: i === 0 ? 'hold' : i === 4 ? 'deny' : 'allow', agent: i < 4 ? 'Studio' : 'Research', account: 'work'
}));
const outcomes: Record<Tone, string> = { success: 'Delivered', info: 'In progress', warn: 'Held', attention: 'Needs input', danger: 'Failed', neutral: 'Offline' };
async function demo(path: string, body?: unknown) {
  const input = body as { id?: number; ticket?: number } | undefined;
  if (path === 'agent-mail/preview') return { ...pending.find(row => row.id === input?.id), ticket: input?.id, sender: 'team@example.org', to: ['print@example.org'], cc: [], bcc: [], envelope: ['print@example.org'], attachments: [], text: 'Hi Nora,\n\nCould you send us the final proof by Friday at noon?\n\nThank you,\nSam' };
  if (path === 'agent-mail/decide') { const index = pending.findIndex(row => row.id === input?.ticket); if (index >= 0) pending.splice(index, 1); return { status: 'simulated' }; }
  return { pending: [...pending], activity };
}
function Catalog() {
  const [theme, setTheme] = useState('dark'), [width, setWidth] = useState('full');
  const mail = useAgentMail(1, demo);
  return <main className="catalog" data-width={width}>
    <style>{`
      html, body { height:auto; overflow:auto; background:var(--bg); }
      .catalog { max-width:60rem; margin:auto; padding:var(--inset-panel); font:var(--type-body); color:var(--text); }
      .catalog > header { display:flex; flex-wrap:wrap; align-items:center; gap:var(--s-4); padding-block:var(--s-5); border-bottom:1px solid var(--line); }
      .catalog h1 { margin:0 auto 0 0; font:var(--type-title); font-size:1.55rem; }
      .catalog article { display:grid; grid-template-columns:minmax(0,1fr); gap:2.5rem; margin:var(--space-section) auto; }
      .catalog[data-width=narrow] article { max-width:22rem; }
      .catalog .swatches { display:grid; grid-template-columns:repeat(auto-fit,minmax(7rem,1fr)); gap:var(--s-3); }
      .catalog .swatches i { display:block; min-height:3rem; border:1px solid var(--line); border-radius:var(--r-2); margin-bottom:var(--s-2); }
      .catalog .ui-tools { gap:var(--s-4); }
    `}</style>
    <header><h1>Starchoir</h1>
      <Segmented label="Theme" value={theme} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={v => { document.documentElement.dataset.theme = v; setTheme(v); }} />
      <Segmented label="Width" value={width} options={[{value:'full', label:'Full'}, {value:'narrow', label:'Narrow'}]} onChange={setWidth} />
    </header>
    <article>
      <Section title="Design system" tools={mail.trigger}><div>Open the envelope for an interactive Agent Mail example. All data is fictional. Decisions stay in this page.</div></Section>
      <Section title="Surfaces and emphasis"><div className="swatches">{['bg', 'surface', 'surface-raised', 'hover', 'selected', 'accent'].map(token => <div key={token}><i style={{ background: `var(--${token})` }}/><code>--{token}</code></div>)}</div></Section>
      <Section title="Type and rhythm"><Facts entries={([['title','Review a request'],['heading','Held messages'],['body','A clear action belongs beside the item it affects.'],['reading','Messages need a comfortable reading width and room between lines.'],['caption','Studio · work · 10:34'],['label','Ready to review']] as const).map(([role, line]) => [role,<span style={{font:`var(--type-${role})`}}>{line}</span>])} /></Section>
      <Section title="Decisions" count={1}><div className="ui-records"><RecordRow title="Print proof for Friday" meta="Studio · work" status={<Outcome tone="warn">Held</Outcome>} action={<CommandButton variant="primary" onClick={() => document.querySelector<HTMLButtonElement>('[aria-label^=\"Agent Mail\"]')?.click()}>Review</CommandButton>}/></div>
        <Callout tone="info" title="Review before sending">A push opens the review. It never approves it.</Callout>
      </Section>
      <Section title="Controls"><Field label="Session name" hint="Use a name you will recognize later."><CommandInput defaultValue="Studio"/></Field>
        <div className="ui-tools"><CommandButton variant="primary">Save</CommandButton><CommandButton>Cancel</CommandButton><CommandButton variant="ghost">Details</CommandButton><CommandButton variant="danger">Discard</CommandButton><CommandButton disabled>Unavailable</CommandButton><Chip>Draft</Chip></div>
      </Section>
      <Section title="Activity"><DataTable label="Example outcomes" rows={Object.keys(outcomes) as Tone[]} rowKey={v=>v} columns={[
        {title:'Tone', cell:t=><code>{t}</code>}, {title:'Outcome', cell:t=><Outcome tone={t}>{outcomes[t]}</Outcome>}
      ]}/></Section>
    </article>{mail.dialog}
  </main>;
}
createRoot(document.getElementById('catalog')!).render(<Catalog />);
