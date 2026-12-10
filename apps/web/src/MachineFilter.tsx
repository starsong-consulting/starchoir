import React from 'react';
import { CommandButton, IconButton, Popover, Segmented, Select } from './CommandControls.tsx';
import { ACTIVITY_FILTERS, CONNECTION_FILTERS, type SessionFilters } from './session-filters.ts';

function FilterPanel({ machines, value, disabled, change, filters, changeFilters, labelsView, active, workspaces, workspace, changeWorkspace }: Parameters<typeof MachineFilter>[0] & { active: boolean }) {
  const panel = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { panel.current?.querySelector<HTMLElement>('[role=combobox]')?.focus(); }, []);
  return <div className="machine-filter-panel" ref={panel}>
    <div className="filter-panel-heading"><strong>Filter sessions</strong>{active && <CommandButton variant="ghost" size="sm" disabled={disabled} onClick={() => { if (value) change(''); if (workspace) changeWorkspace?.(''); if (filters.connection || filters.activity) changeFilters({ connection: '', activity: '' }); }}>Clear all</CommandButton>}</div>
    <div className="filter-field"><span id="machine-filter-label">Machine</span><Select id="machine-filter" aria-labelledby="machine-filter-label" size="sm" title={`${machines.filter(machine => !machine.revoked).length} authorized machines`} value={value} disabled={disabled} onChange={event => change(event.target.value)}
      options={[{ value: '', label: 'All machines' }, ...machines.map(machine => ({ value: machine.id, label: `${machine.label}${machine.revoked ? ' (revoked)' : ''}` }))]} /></div>
    {workspaces && workspaces.length > 1 && <div className="filter-field"><span id="workspace-filter-label">Workspace</span><Select aria-labelledby="workspace-filter-label" size="sm" disabled={disabled} value={workspace ?? ''} onChange={event => changeWorkspace?.(event.target.value)}
      options={[{ value: '', label: 'All workspaces' }, ...workspaces.map(space => ({ value: space.id, label: `${space.name}${space.crosstalk ? ' (crosstalk)' : ''}` }))]} /></div>}
    <div className="filter-field"><span>Connection</span><Segmented label="Connection" size="sm" disabled={disabled} value={filters.connection} onChange={connection => changeFilters({ ...filters, connection })}
      options={CONNECTION_FILTERS.map(option => ({ value: option.value, label: option.value ? option.label : 'All' }))} /></div>
    <div className="filter-field"><span id="activity-filter-label">Activity</span><Select aria-labelledby="activity-filter-label" size="sm" disabled={disabled} value={filters.activity} onChange={event => changeFilters({ ...filters, activity: event.target.value as SessionFilters['activity'] })}
      options={ACTIVITY_FILTERS.map(option => ({ value: option.value, label: option.label }))} /></div>
    {labelsView && <p>Labels view hides offline sessions.</p>}
  </div>;
}

export function MachineFilter(props: { machines: { id: string; label: string; revoked?: number }[]; value: string; disabled: boolean; change: (machine: string) => void; filters: SessionFilters; changeFilters: (filters: SessionFilters) => void; labelsView: boolean;
  workspaces?: { id: string; name: string; crosstalk?: boolean }[]; workspace?: string; changeWorkspace?: (id: string) => void }) {
  const { machines, value, filters, workspaces, workspace } = props;
  const current = machines.find(machine => machine.id === value)?.label;
  const active = !!(value || workspace || filters.connection || filters.activity);
  const description = [current, workspace && workspaces?.find(space => space.id === workspace)?.name, filters.connection && CONNECTION_FILTERS.find(option => option.value === filters.connection)?.label, filters.activity && ACTIVITY_FILTERS.find(option => option.value === filters.activity)?.label].filter(Boolean).join(', ');
  return <div className="machine-filter" data-active={active}>
    <Popover label="Filter sessions" align="end" trigger={trigger => <IconButton {...trigger} icon="filter" size="sm" label="Filter sessions" title={description ? `Filter sessions: ${description}` : 'Filter sessions'} />}>
      <FilterPanel {...props} active={active} />
    </Popover>
  </div>;
}
