import React from 'react';

const palette = [
  ['#0068c9', '#dceeff'], ['#7040c4', '#ede3ff'], ['#087d72', '#d8f3ed'],
  ['#b84065', '#ffe2ed'], ['#b75b00', '#ffecd6'], ['#007f9a', '#d9f4fa'],
  ['#3d7b24', '#e3f1d9'], ['#a43aa6', '#f7dff8'],
];
export function machineAvatar(machine: string) {
  let seed = 2166136261;
  for (let index = 0; index < machine.length; index++) seed = Math.imul(seed ^ machine.charCodeAt(index), 16777619) >>> 0;
  const colors = palette[seed % palette.length];
  const cells: [number, number][] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    if ((seed >>> 0) % 3 === 0 || x === 2 && y === 2) {
      cells.push([x + 1, y + 1]);
      if (x !== 2) cells.push([5 - x, y + 1]);
    }
  }
  return { colors, cells };
}
export function MachineAvatar({ machine, label, connection, title }: { machine: string; label: string; connection: string; title?: string }) {
  const { colors, cells } = machineAvatar(machine);
  return <span className="session-connection machine-avatar" role="img" aria-label={`${label} · Connection: ${connection}`} title={title ?? `${label} · ${connection}`}><svg viewBox="0 0 7 7" aria-hidden="true" focusable="false"><rect width="7" height="7" rx="1.2" fill={colors[1]} />{cells.map(([x, y]) => <rect key={`${x}/${y}`} x={x} y={y} width="1" height="1" rx=".12" fill={colors[0]} />)}</svg></span>;
}
