import React from 'react';
import type { PlotSpec } from '../../../packages/protocol/src/plot.ts';

const DAY = 86_400_000;
const COLORS = ['#147d78', '#d65a31', '#4263a5', '#9b6aaf', '#b17a16', '#3e8a50', '#bd4776', '#65758b'];
type Point = { x: number; y: number; label: string; series: string; color: string };

function numberLabel(value: number) {
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 1_000_000 || magnitude < 0.001) return value.toExponential(1);
  return Number(value.toPrecision(4)).toLocaleString();
}
function stepFor(span: number, count: number) {
  const raw = span / count;
  const power = Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(raw || 1)));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}
function linearTicks(min: number, max: number, count = 5) {
  const step = stepFor(max - min, count);
  const ticks: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max && ticks.length < 10;) {
    if (value >= min) ticks.push(value);
    if (value + step <= value) break;
    value += step;
  }
  return ticks;
}
function dateLabel(value: number, span: number) {
  const date = new Date(value);
  if (span < 60_000) return date.toISOString().slice(11, span < 5_000 ? 23 : 19);
  if (span < 2 * 86_400_000) return date.toISOString().slice(5, 16).replace('T', ' ');
  return new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...(span > 365 * 86_400_000 ? { year: 'numeric', month: 'short' } : { month: 'short', day: 'numeric' }) }).format(date);
}

export function GraphView({ spec }: { spec: PlotSpec }) {
  const [visible, setVisible] = React.useState(() => new Set(spec.series.map(series => series.name)));
  const [zoom, setZoom] = React.useState(1);
  const [center, setCenter] = React.useState<number>();
  const [hovered, setHovered] = React.useState<{ point: Point; px: number; py: number }>();
  const [showData, setShowData] = React.useState(false);
  const chart = React.useRef<SVGSVGElement>(null);
  const [width, setWidth] = React.useState(720);
  React.useEffect(() => {
    if (!chart.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, Math.round(entry.contentRect.width))));
    observer.observe(chart.current);
    return () => observer.disconnect();
  }, []);
  const height = Math.max(220, Math.min(440, width * .54));
  const clipId = `plot-clip-${React.useId().replaceAll(':', '')}`;
  const categories = [...new Set(spec.series.flatMap(series => series.points.map(([x]) => typeof x === 'string' ? x : '')))].filter(Boolean);
  const categoryIndex = new Map(categories.map((value, index) => [value, index]));
  const xValue = (value: number | string) => spec.xKind === 'number' ? value as number : spec.xKind === 'date' ? Date.parse(value as string) : categoryIndex.get(value as string) ?? 0;
  const originals = React.useMemo(() => spec.series.flatMap((series, index) => series.points.map(([x, y]) => ({ x: xValue(x), y, label: String(x), series: series.name, color: series.color ?? COLORS[index % COLORS.length] }))), [spec]);
  const active = originals.filter(point => visible.has(point.series));
  const source = active.length ? active : originals;
  const xSet = [...new Set(originals.map(point => point.x))].sort((a, b) => a - b);
  const rawMinX = spec.xKind === 'category' ? -0.5 : xSet[0];
  const rawMaxX = spec.xKind === 'category' ? categories.length - 0.5 : xSet.at(-1)!;
  const nearestGap = xSet.length > 1 ? Math.min(...xSet.slice(1).map((value, index) => value - xSet[index])) : 0;
  const precisionPad = Math.max(Math.abs(rawMinX), Math.abs(rawMaxX)) * Number.EPSILON * 64;
  const xPadding = rawMinX === rawMaxX ? (spec.xKind === 'date' ? DAY : Math.max(Math.abs(rawMinX) * .05, 1)) : Math.max(precisionPad, spec.kind === 'bar' && spec.xKind !== 'category' ? nearestGap / 2 : 0);
  const fullMinX = rawMinX - xPadding; const fullMaxX = rawMaxX + xPadding;
  const fullSpanX = fullMaxX - fullMinX;
  const middleX = center ?? (fullMinX + fullMaxX) / 2;
  const spanX = Math.max(fullSpanX / zoom, 100 * Number.MIN_VALUE);
  const minX = zoom === 1 ? fullMinX : Math.max(fullMinX, middleX - spanX / 2);
  const maxX = zoom === 1 ? fullMaxX : Math.min(fullMaxX, middleX + spanX / 2);
  const yValues = source.map(point => point.y);
  let minY = Math.min(...yValues); let maxY = Math.max(...yValues);
  if (spec.yScale === 'linear' && (spec.kind === 'bar' || spec.kind === 'area')) { minY = Math.min(0, minY); maxY = Math.max(0, maxY); }
  if (minY === maxY) { if (spec.yScale === 'log') { minY /= 1.5; maxY *= 1.5; } else { const pad = Math.max(Math.abs(minY) * .08, 1); minY -= pad; maxY += pad; } }
  if (spec.yScale === 'linear') { const pad = (maxY - minY) * .08; minY -= pad; maxY += pad; }
  else { minY = 10 ** Math.floor(Math.log10(minY)); maxY = 10 ** Math.ceil(Math.log10(maxY)); if (minY === maxY) maxY *= 10; }
  const left = 70; const right = width - 24; const top = 12; const bottom = height - (spec.xLabel ? 52 : 31);
  const plotWidth = right - left; const plotHeight = bottom - top;
  const px = (value: number) => left + ((value - minX) / (maxX - minX || 1)) * plotWidth;
  const py = (value: number) => spec.yScale === 'log' ? bottom - ((Math.log10(value) - Math.log10(minY)) / (Math.log10(maxY) - Math.log10(minY) || 1)) * plotHeight : bottom - ((value - minY) / (maxY - minY || 1)) * plotHeight;
  const yTicks = spec.yScale === 'log' ? Array.from({ length: 8 }, (_, index) => 10 ** Math.round(Math.log10(minY) + (Math.log10(maxY) - Math.log10(minY)) * index / 7)).filter((value, index, values) => value >= minY && value <= maxY && values.indexOf(value) === index) : linearTicks(minY, maxY);
  const tickCount = Math.max(2, Math.min(8, Math.floor(plotWidth / (spec.xKind === 'number' ? 65 : 86))));
  const xTicks = spec.xKind === 'category' ? categories.flatMap((label, value) => value % Math.ceil(categories.length / tickCount) ? [] : [{ value, label: label.length > 12 ? `${label.slice(0, 11)}…` : label }]) : spec.xKind === 'date' ? Array.from({ length: tickCount }, (_, index) => { const value = minX + (maxX - minX) * index / (tickCount - 1); return { value, label: dateLabel(value, maxX - minX) }; }).filter((tick, index, ticks) => tick.label !== ticks[index - 1]?.label) : linearTicks(minX, maxX, tickCount - 1).map(value => ({ value, label: numberLabel(value) }));
  const bySeries = spec.series.map((series, index) => ({ name: series.name, color: series.color ?? COLORS[index % COLORS.length], points: originals.filter(point => point.series === series.name).sort((a, b) => a.x - b.x) }));
  const barWidth = Math.min(54, (nearestGap || fullSpanX) / (maxX - minX || 1) * plotWidth * .76 / spec.series.length);
  const barX = (point: Point, index: number) => px(point.x) + (index - (spec.series.length - 1) / 2) * barWidth;
  const baseline = spec.yScale === 'log' ? bottom : py(Math.max(minY, Math.min(maxY, 0)));
  const pointAt = (event: React.PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = (event.clientX - bounds.left) * width / bounds.width; const y = (event.clientY - bounds.top) * height / bounds.height;
    if (x < left || x > right || y < top || y > bottom) { setHovered(undefined); return; }
    let best: { point: Point; px: number; py: number; distance: number } | undefined;
    for (const [index, series] of bySeries.entries()) {
      if (!visible.has(series.name)) continue;
      for (const point of series.points) {
        const cx = spec.kind === 'bar' ? barX(point, index) : px(point.x); const cy = py(point.y);
        if (cx < left || cx > right) continue;
        const targetY = spec.kind === 'bar' ? Math.max(Math.min(cy, baseline), Math.min(y, Math.max(cy, baseline))) : cy;
        const distance = Math.hypot(cx - x, targetY - y);
        if (!best || distance < best.distance) best = { point, px: cx, py: cy, distance };
      }
    }
    setHovered(best && best.distance < 28 ? best : undefined);
  };
  const zoomBy = (factor: number, shift = 0) => {
    if (spec.xKind === 'category') return;
    const next = Math.max(1, Math.min(32, zoom * factor));
    const oldSpan = fullSpanX / zoom; const newSpan = fullSpanX / next;
    const nextCenter = middleX + shift * oldSpan;
    setCenter(Math.max(fullMinX + newSpan / 2, Math.min(fullMaxX - newSpan / 2, nextCenter))); setZoom(next); setHovered(undefined);
  };
  const visibleCount = bySeries.filter(series => visible.has(series.name)).length;
  return <figure className="plot-figure" aria-label={`Graph: ${spec.title}`}>
    <figcaption className="plot-heading"><div><h3>{spec.title}</h3>{spec.xLabel && <span>{spec.xLabel}{spec.yLabel ? ` · ${spec.yLabel}` : ''}</span>}</div><div className="plot-controls" aria-label="Graph controls"><button type="button" aria-label="Pan left" disabled={spec.xKind === 'category' || zoom === 1} onClick={() => zoomBy(1, -.2)}>←</button><button type="button" aria-label="Zoom out" disabled={spec.xKind === 'category' || zoom === 1} onClick={() => zoomBy(1 / 1.5)}>−</button><button type="button" aria-label="Zoom in" disabled={spec.xKind === 'category' || zoom >= 32} onClick={() => zoomBy(1.5)}>+</button><button type="button" aria-label="Pan right" disabled={spec.xKind === 'category' || zoom === 1} onClick={() => zoomBy(1, .2)}>→</button><button type="button" aria-label="Reset zoom" disabled={zoom === 1} onClick={() => { setZoom(1); setCenter(undefined); setHovered(undefined); }}>Reset</button></div></figcaption>
    <div className="plot-legend" role="group" aria-label="Graph series">{bySeries.map(series => <button key={series.name} type="button" aria-pressed={visible.has(series.name)} onClick={() => { setHovered(undefined); setVisible(previous => { const next = new Set(previous); if (next.has(series.name)) next.delete(series.name); else next.add(series.name); return next; }); }}><span style={{ '--plot-color': series.color } as React.CSSProperties} />{series.name}</button>)}</div>
    <svg ref={chart} className="plot-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${spec.title}, ${spec.kind} chart`} onPointerMove={pointAt} onPointerDown={pointAt} onPointerLeave={() => setHovered(undefined)}>
      <defs><clipPath id={clipId}><rect x={left} y={top} width={plotWidth} height={plotHeight} /></clipPath></defs>
      <rect className="plot-background" x={left} y={top} width={plotWidth} height={plotHeight} />
      {yTicks.map(value => <g key={`y-${value}`}><line className="plot-grid" x1={left} x2={right} y1={py(value)} y2={py(value)} /><text className="plot-tick" x={left - 10} y={py(value) + 4} textAnchor="end">{numberLabel(value)}</text></g>)}
      {xTicks.map(tick => <g key={`x-${tick.value}`}><line className="plot-grid plot-grid-x" x1={px(tick.value)} x2={px(tick.value)} y1={top} y2={bottom} /><text className="plot-tick" x={px(tick.value)} y={bottom + 24} textAnchor="middle">{tick.label}</text></g>)}
      <line className="plot-axis" x1={left} x2={right} y1={bottom} y2={bottom} /><line className="plot-axis" x1={left} x2={left} y1={top} y2={bottom} />
      {visibleCount === 0 && <text className="plot-empty" x={(left + right) / 2} y={(top + bottom) / 2} textAnchor="middle">Select a series to display it</text>}
      <g clipPath={`url(#${clipId})`}>{bySeries.map((series, seriesIndex) => {
        if (!visible.has(series.name)) return null;
        const points = series.points;
        if (spec.kind === 'bar') return <g key={series.name} className="plot-bars">{points.map((point, index) => { const x = barX(point, seriesIndex); const y = py(point.y); return <rect key={index} x={x - barWidth / 2} y={Math.min(y, baseline)} width={barWidth} height={Math.abs(baseline - y)} fill={series.color}><title>{`${series.name}: ${point.label}, ${point.y}`}</title></rect>; })}</g>;
        const path = points.map((point, index) => `${index ? 'L' : 'M'}${px(point.x).toFixed(2)},${py(point.y).toFixed(2)}`).join(' ');
        const area = `${path} L${px(points.at(-1)!.x).toFixed(2)},${baseline.toFixed(2)} L${px(points[0].x).toFixed(2)},${baseline.toFixed(2)} Z`;
        return <g key={series.name} className={`plot-series plot-series-${spec.kind}`} style={{ '--plot-color': series.color } as React.CSSProperties}>
          {spec.kind === 'area' && <path className="plot-area" d={area} />}
          {spec.kind !== 'scatter' && <path className="plot-line" d={path} />}
          {(spec.kind === 'scatter' || points.length <= 32) && points.map((point, index) => <circle key={`${point.x}-${index}`} className="plot-point" cx={px(point.x)} cy={py(point.y)} r={spec.kind === 'scatter' ? 4 : 2.5}><title>{`${series.name}: ${point.label}, ${point.y}`}</title></circle>)}
        </g>;
      })}{hovered && <g className="plot-crosshair"><line x1={hovered.px} x2={hovered.px} y1={top} y2={bottom} /><circle cx={hovered.px} cy={hovered.py} r="6" /></g>}</g>
      {spec.xLabel && <text className="plot-label" x={(left + right) / 2} y={height - 8} textAnchor="middle">{spec.xLabel}</text>}
      {spec.yLabel && <text className="plot-label" transform={`translate(18 ${(top + bottom) / 2}) rotate(-90)`} textAnchor="middle">{spec.yLabel}</text>}
    </svg>
    <div className="plot-readout">{hovered ? `${hovered.point.series} · ${hovered.point.label} · ${hovered.point.y}` : `${spec.kind} chart · ${originals.length} points${spec.xKind === 'date' ? ' · UTC' : ''}`}</div>
    <details className="plot-data" onToggle={event => setShowData(event.currentTarget.open)}><summary>View data</summary>{showData && <div className="tool-table"><table aria-label={`${spec.title} data`}><thead><tr><th scope="col">Series</th><th scope="col">{spec.xLabel || 'X'}</th><th scope="col">{spec.yLabel || 'Y'}</th></tr></thead><tbody>{originals.map((point, index) => <tr key={index}><td>{point.series}</td><td>{point.label}</td><td>{point.y}</td></tr>)}</tbody></table></div>}</details>
  </figure>;
}
