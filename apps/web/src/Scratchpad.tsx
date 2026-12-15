import React from 'react';
import { MAX_SCRATCHPAD_CHARS } from '../../../packages/protocol/src/files.ts';
import { fileApi } from './files.ts';

export function Scratchpad({ session }: { session: string }) {
  const [text, setText] = React.useState('');
  const [dirty, setDirty] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const current = React.useRef(''); const dirtyRef = React.useRef(false); const epoch = React.useRef(0);
  React.useEffect(() => {
    let alive = true; let reading = false;
    async function read() {
      if (reading || dirtyRef.current) return;
      reading = true; const version = epoch.current;
      try {
        const result = await fileApi(session, { kind: 'scratchpad_read' });
        if (alive && version === epoch.current && !dirtyRef.current && result.text !== undefined) { current.current = result.text; setText(result.text); setLoaded(true); setError(''); }
      } catch { if (alive) setError('Could not read the scratchpad. Check the session connection.'); }
      finally { reading = false; }
    }
    void read(); const timer = window.setInterval(() => void read(), 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [session]);
  async function save() {
    const value = current.current; epoch.current++; setSaving(true); setError('');
    try {
      await fileApi(session, { kind: 'scratchpad_write', text: value });
      if (current.current === value) { dirtyRef.current = false; setDirty(false); }
    } catch { setError('Could not save the scratchpad. Your edits are still here.'); }
    finally { setSaving(false); }
  }
  return <section className="sheet-section"><h3>Scratchpad</h3><p>Shared with the agent. The last saved version wins.</p>
    <textarea aria-label="Scratchpad Markdown" value={text} disabled={!loaded} maxLength={MAX_SCRATCHPAD_CHARS} rows={16} onChange={event => { epoch.current++; dirtyRef.current = true; current.current = event.target.value; setText(event.target.value); setDirty(true); }} />
    <div><button type="button" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save notes'}</button>{dirty && <span> Unsaved changes</span>}</div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
