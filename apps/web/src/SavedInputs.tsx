import { CommandButton, CommandTextarea, DialogCopy } from './CommandControls.tsx';
import { FooterSection, FooterDialogContext } from './FooterSection.tsx';
import React from 'react';
import { DRAFT_CHANGED_EVENT, draftText, type DraftStore, type InputDraft } from './drafts.ts';
import type { SavedFollowup } from './followups.ts';
import { CopyIdentifier } from './CopyIdentifier.tsx';
export function SavedInputs({ store, messages, changed }: { store?: DraftStore; messages: SavedFollowup[]; changed: (row: InputDraft) => void }) {
  const [notice, setNotice] = React.useState(''); const [open, setOpen] = React.useState(React.useContext(FooterDialogContext)); const [, refresh] = React.useState(0);
  React.useEffect(() => { if (!open) return; const update = () => refresh(value => value + 1); window.addEventListener(DRAFT_CHANGED_EVENT, update); window.addEventListener('storage', update); return () => { window.removeEventListener(DRAFT_CHANGED_EVENT, update); window.removeEventListener('storage', update); }; }, [open]);
  let rows: ReturnType<DraftStore['all']> = [];
  try { rows = store?.all() ?? []; } catch { /* unreadable records remain on disk */ }
  const nonempty = rows.filter(row => draftText(row).trim());
  function download() {
    try {
      const body = JSON.stringify({ version: 1, inputs: store?.all() ?? [], messages }, null, 2);
      const url = URL.createObjectURL(new Blob([body], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = 'pi-input-recovery.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Export contains private text. Keep the file safe.');
    } catch { setNotice('Could not export saved input. Copy the visible draft and notes before refreshing.'); }
  }
  return <FooterSection className="followup-storage saved-inputs" onToggle={event => { const next = event.currentTarget.open; setOpen(next); if (next) refresh(value => value + 1); }}><summary>Saved inputs · {nonempty.length}</summary><DialogCopy>Unsent drafts and unconfirmed answers stay saved on this device. Submitted answer copies clear automatically when their question closes. Logging out keeps unsent input; clearing browser data does not. Export includes saved drafts, answers and message copies, but not login credentials or conversation history. Exports contain private text.</DialogCopy><CommandButton onClick={download}>Export saved inputs</CommandButton>{nonempty.map((row, index) => <div className="saved-input-item" key={`${row.scope.machine}/${row.scope.localId}/${row.value.kind}/${row.value.kind === 'composer' ? '' : row.value.id}`}><div className="saved-input-heading"><strong>{row.value.kind === 'composer' ? 'Message draft' : row.value.kind === 'form' ? 'Form answers' : 'Questionnaire answers'}</strong><CopyIdentifier label="Saved conversation ID" value={row.scope.localId} display={row.scope.localId.slice(0, 8)} /></div><CommandTextarea readOnly aria-label={`Saved input ${index + 1}`} value={draftText(row)} /><CommandButton variant="danger" onClick={() => { if (!window.confirm('Delete this saved input from this device? Copy or export it first if needed.')) return; try { store?.forget(row); refresh(value => value + 1); changed(row); } catch { setNotice('Could not delete this saved input.'); } }}>Delete saved input</CommandButton></div>)}{notice && <p role="status">{notice}</p>}</FooterSection>;
}
