import React from 'react';
import { forecastBand, forecastRange, projectPace, resetDelta, friendlyWhen, type PacePoint, type PaceProjection } from './usage-pace.ts';
import { IconButton } from './CommandControls.tsx';

type Bucket = { at: number; total: number };
interface Account { provider: string; resetsAt: number; points: PacePoint[]; activity: Bucket[] }
interface Spend { provider: string; total: number; points: { at: number; total: number }[] }
interface Snapshot { at: number; accounts: Account[]; activity: Bucket[]; spend?: Spend[] }
const PROVIDER_LABELS: Record<string, string> = { 'openai-codex': 'Codex', claude: 'Claude', agy: 'Antigravity', openrouter: 'OpenRouter', openai: 'OpenAI', google: 'Google', anthropic: 'Claude' };
const providerLabel = (provider: string) => PROVIDER_LABELS[provider] ?? provider;
const dollars = (value: number) => `$${value < 10 ? value.toFixed(2) : value.toFixed(0)}`;
/** Pay-per-use spend over the last seven days, one cumulative line per provider. */
function SpendCurves({ spend, now }: { spend: Spend[]; now: number }) {
  const start = now - 7 * 86_400_000, top = Math.max(1, ...spend.map(s => s.total));
  const x = (at: number) => 4 + 282 * Math.max(0, at - start) / (now - start), y = (v: number) => 72 - 66 * v / top;
  return <svg viewBox="0 0 290 76" role="img" aria-label={`Spend in the last seven days: ${spend.map(s => `${providerLabel(s.provider)} ${dollars(s.total)}`).join(', ')}`}>
    <path d="M4 72h282" stroke="var(--line)" />
    {spend.map((s, i) => <polyline key={s.provider} stroke={colors[i % colors.length]} strokeWidth="2" fill="none" points={[`${x(start)},${y(0)}`, ...s.points.flatMap(p => [`${x(p.at)},${y(p.total)}`]), `${x(now)},${y(s.total)}`].join(' ')} />)}
  </svg>;
}
const WEEK = 7 * 86400_000, colors = ['var(--accent)', 'var(--warn)', 'var(--info)', 'var(--success)', 'var(--danger)'];
const pref = (key: string) => { try { return window.localStorage.getItem('starchoir.usage-panel.' + key); } catch { return null; } };
function save(key: string, value: string) { try { window.localStorage.setItem('starchoir.usage-panel.' + key, value); } catch { /* Optional display preferences. */ } }
function id(a: Account) { return `${a.provider}/${a.resetsAt}`; }
const forecast = (pace: PaceProjection, now: number) => `${pace.provisional ? 'Rough estimate' : 'Estimated range'}: ${forecastRange(pace)} at reset${pace.runOutAt && pace.rate ? ` · limit ${friendlyWhen(pace.runOutAt, now)}` : ''}`;
const resetTime = new Intl.DateTimeFormat(undefined, { weekday:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).format;
/** `height` is the drawing's height in viewBox units at a width of 300; a taller box gives the curves more room. */
const Curves = React.memo(function Curves({ all, now, activity, selected, height = activity ? 100 : 75 }: { all: Account[]; now: number; activity?: Bucket[]; selected?: Account; height?: number }) {
  const accounts = selected ? [selected] : all;
  const start = selected ? selected.resetsAt - WEEK : Math.min(now - WEEK, ...accounts.map(a => a.resetsAt - WEEK));
  const end = Math.max(now, ...accounts.map(a => a.resetsAt));
  const x = (t: number) => Math.max(0, Math.min(290, 290 * (t - start) / (end - start)));
  const base = height - (activity ? 30 : 5), y = (pct: number) => base - Math.min(100, Math.max(0, pct)) * (base - 5) / 100;
  const visibleActivity = activity?.filter(b => b.at >= start);
  const peak = Math.max(1, ...(visibleActivity ?? []).map(b => b.total));
  return <><svg viewBox={`-4 0 300 ${height}`} role="img" aria-label="Weekly allowance: measured usage, forecast and uncertainty band">
    {[0,50,100].map(level => <line key={level} x2="290" y1={y(level)} y2={y(level)} stroke="var(--line)" />)}
    {/* Each account's week boundaries as faint vertical lines. */}
    {[...new Set(accounts.flatMap(a => [a.resetsAt - WEEK, a.resetsAt]))].filter(at => at > start && at < end).map(at => <line key={`reset-${at}`} x1={x(at)} x2={x(at)} y1="3" y2={base + 1} stroke="var(--line)" strokeWidth="0.8"><title>Reset {resetTime(at)}</title></line>)}
    <line x1={x(now)} x2={x(now)} y1="3" y2={base + 1} stroke="var(--muted)" strokeDasharray="1 2"><title>Now</title></line>
    {accounts.map((a,index) => { const i = selected ? all.indexOf(a) : index;
      const last = a.points.at(-1), pace = projectPace(a.points,a.resetsAt,now); if (!last) return null;
      return <g key={id(a)} stroke={colors[i % colors.length]} fill="none"><title>{a.provider}: {last.percent}% used, resets {resetTime(a.resetsAt)}</title>
        {pace && <><polygon points={forecastBand(last, a.resetsAt, pace).map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} fill={colors[i % colors.length]} fillOpacity=".23" stroke="none"><title>{forecast(pace, now)}</title></polygon>
          <line strokeDasharray="3 2" x1={x(last.at)} y1={y(last.percent)} x2={x(pace.runOutAt ?? a.resetsAt)} y2={y(pace.atReset)} /></>}
        <polyline strokeWidth="1.6" points={a.points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} />
        <path d={`M${x(a.resetsAt)-2},${base + 2}h4l-2,-3z`} /><circle cx={x(last.at)} cy={y(last.percent)} r="2.8" fill={colors[i % colors.length]} stroke="var(--surface)" strokeWidth="0.8" /></g>; })}
    {visibleActivity?.map(b => <rect key={b.at} fill="var(--muted)" x={x(b.at)} y={height-2-22*b.total/peak} width={Math.max(1, x(b.at+3600000)-x(b.at))} height={22*b.total/peak}><title>{resetTime(b.at)}: {Math.round(b.total).toLocaleString()} weighted tokens</title></rect>)}
  </svg></>;
});
function legendUsage(a: Account, now: number) {
  const pace = projectPace(a.points, a.resetsAt, now);
  return <>{pace && <small className="usage-legend-delta">{resetDelta(pace, a.resetsAt)} </small>}{a.points.at(-1)?.percent.toFixed(0)}%</>;
}

/** Overview: one meter per account with the used share, the projected share at reset, and when it runs out. */
function Meters({ accounts, now, label }: { accounts: Account[]; now: number; label: (a: Account) => string }) {
  return <div className="usage-meters">{accounts.map((a, i) => {
    const used = a.points.at(-1)?.percent ?? 0, pace = projectPace(a.points, a.resetsAt, now), projected = Math.min(100, pace?.atReset ?? used);
    return <div key={id(a)} className="usage-meter" title={`${label(a)}: ${used.toFixed(1)}% used, resets ${resetTime(a.resetsAt)}`}>
      <span className="usage-meter-name"><i style={{ background: colors[i % colors.length] }} />{label(a)}</span>
      <span className="usage-meter-track" role="meter" aria-label={`${label(a)} weekly allowance used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)} aria-valuetext={pace ? `${used.toFixed(0)}% used. ${forecast(pace, now)}` : undefined}>
        <span className="usage-meter-projected" data-over={!!pace?.runOutAt || undefined} style={{ width: `${projected}%` }} />
        {pace && <span className="usage-meter-range" title={forecast(pace, now)} style={{ left: `${Math.min(100, pace.lowAtReset)}%`, width: `${Math.min(100, pace.highAtReset) - Math.min(100, pace.lowAtReset)}%`, color: colors[i % colors.length] }} />}
        <span className="usage-meter-used" style={{ width: `${Math.min(100, used)}%`, background: colors[i % colors.length] }} />
      </span>
      <span className="usage-meter-value">{used.toFixed(0)}%</span>
      {pace && <span className="usage-meter-value" style={{ color: pace.runOutAt !== undefined ? 'var(--danger)' : undefined }} title={pace.runOutAt !== undefined ? (pace.rate ? 'Estimated time short of reset' : 'Allowance exhausted') : 'Estimated allowance left at reset'}>{resetDelta(pace, a.resetsAt)}</span>}
      <small className="usage-meter-detail">Resets {resetTime(a.resetsAt)}{pace && ` · est. ${forecastRange(pace)}`}</small>
    </div>;
  })}</div>;
}
/** Curves sized to fill their box: the drawing's height follows the box's aspect ratio. */
function FillingCurves(props: React.ComponentProps<typeof Curves>) {
  const box = React.useRef<HTMLDivElement>(null), [height, setHeight] = React.useState<number>();
  React.useLayoutEffect(() => {
    const node = box.current; if (!node) return;
    const read = () => { if (node.clientWidth) setHeight(Math.max(props.activity ? 100 : 75, Math.round(300 * node.clientHeight / node.clientWidth))); };
    read(); const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined; observer?.observe(node);
    return () => observer?.disconnect();
  }, [!!props.activity]);
  return <div ref={box} className="usage-fill"><Curves {...props} height={height} /></div>;
}
function ObservedUsage({ points, color }: { points: PacePoint[]; color: string }) {
  const first = points[0], last = points.at(-1)!;
  const ceiling = Math.max(10, Math.ceil(Math.max(...points.map(p => p.percent)) / 10) * 10);
  const x = (at: number) => first.at === last.at ? 145 : 4 + 282 * (at-first.at)/(last.at-first.at);
  const y = (v: number) => 32 - 28*v/ceiling;
  return <div><small>Measured · 0–{ceiling}% · {resetTime(first.at)}{first.at !== last.at && ` to ${resetTime(last.at)}`}</small>
    <svg viewBox="0 0 290 36" role="img" aria-label={`Measured usage: ${first.percent}% to ${last.percent}%`}>
      <path d="M4 32h282" stroke="var(--line)" /><polyline points={points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} stroke={color} strokeWidth="2" fill="none" />
      <circle cx={x(last.at)} cy={y(last.percent)} r="3" fill={color} />
    </svg></div>;
}
export const SidebarUsage = React.memo(function SidebarUsage({ visible, load, busy, online, openPane }: { visible: boolean; load: (signal: AbortSignal) => Promise<Snapshot>; busy: number; online: number; openPane?: () => void }) {
  const [open, setOpen] = React.useState(() => pref('open') === 'true'), [auto, setAuto] = React.useState(() => pref('auto') === 'true');
  const [choice, setChoice] = React.useState(() => pref('choice') ?? 'overview');
  const [data, setData] = React.useState<Snapshot>(), [error, setError] = React.useState(false);
  React.useEffect(() => {
    if (!visible) return;
    const controller = new AbortController(); let timer: number;
    // The collapsed summary refreshes less often than the open charts.
    async function read() { try { const sample = await load(controller.signal); if (!controller.signal.aborted) { setData(sample); setError(false); } } catch { if (!controller.signal.aborted) setError(true); }
      if (!controller.signal.aborted) timer = window.setTimeout(read, open ? 10000 : 60000);
    }
    void read(); return () => { controller.abort(); window.clearTimeout(timer); };
  }, [open, visible, load]);
  const rail = React.useRef<HTMLDivElement>(null);
  const accounts = data?.accounts ?? [];
  const label = (a: Account) => { const siblings = accounts.filter(b => b.provider === a.provider); return (providerLabel(a.provider) ?? a.provider) + (siblings.length > 1 ? ` ${siblings.indexOf(a) + 1}` : ''); };
  const pages: { key:string; title:string; account?:Account }[] = [{key:'overview', title:'Overview'}];
  if (accounts.length) pages.push({key:'curves', title:'Account curves'}, ...accounts.map(account => ({key:id(account), title:label(account), account})));
  const spend = data?.spend ?? [];
  if (spend.length) pages.push({ key: 'spend', title: 'Pay-per-use spend' });
  const choices = pages.map(page => page.key), keys = JSON.stringify(choices);
  const current = choices.includes(choice) ? choice : 'overview';
  const index = choices.indexOf(current);
  React.useLayoutEffect(() => {
    const track = rail.current, page = track?.children[index] as HTMLElement | undefined;
    if (track && page && Math.abs(track.scrollLeft - page.offsetLeft) > 1) track.scrollLeft = page.offsetLeft;
  }, [index, open, visible, error, !!data]);
  React.useEffect(() => { if (!open || !visible || !auto || error || choices.length < 2) return; const list: string[] = JSON.parse(keys);
    const handle = window.setInterval(() => setChoice(old => list[(list.indexOf(old) + 1) % list.length]), 10000); return () => window.clearInterval(handle);
  }, [open, visible, auto, keys, error]);
  const pick = (value: string) => { setChoice(value); save('choice', value); setAuto(false); save('auto','false'); };
  const toggle = () => { save('open',String(!open)); setOpen(!open); };
  const summary = accounts.map((a,j) => { const last = a.points.at(-1), pace = projectPace(a.points,a.resetsAt,data!.at);
    return <span key={id(a)} className="usage-summary-item" title={`${label(a)}: resets ${resetTime(a.resetsAt)}`}><i style={{ background:colors[j%colors.length] }} />{label(a)} {last?.percent.toFixed(0)}%{pace && <small title={forecast(pace,data!.at)}>Est. {forecastRange(pace)}</small>}</span>; });
  return <section className="sidebar-panel sidebar-usage" aria-label="Usage" data-open={open || undefined}>
    <div className="usage-bar">
      {open && visible && data && !error && choices.length > 1 ? <div className="usage-dots" role="group" aria-label="Choose usage page" onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? (index+1)%choices.length : event.key === 'ArrowLeft' ? (index+choices.length-1)%choices.length : event.key === 'Home' ? 0 : event.key === 'End' ? choices.length-1 : -1;
          if (next < 0) return;
          event.preventDefault(); event.stopPropagation(); pick(choices[next]); (event.currentTarget.children[next] as HTMLButtonElement).focus();
        }}>{pages.map(({ key, title },i) => <button key={key} type="button" title={title} aria-label={`Show ${title}`} aria-current={i === index ? 'page' : undefined} tabIndex={i === index ? 0 : -1} onClick={() => pick(key)} />)}</div>
        : !open ? <button type="button" className="usage-summary" aria-label="Show usage" onClick={toggle}>{error ? 'Usage unavailable' : !data ? 'Loading usage…' : accounts.length ? summary : `${busy}/${online} sessions active`}</button> : <span />}
      {open && visible && data && !error && choices.length > 1 && <button type="button" className="usage-rotation" title={auto ? 'Pause rotation' : 'Play slideshow'} aria-label={auto ? 'Pause rotation' : 'Play slideshow'} onClick={() => { setAuto(!auto); save('auto',String(!auto)); }}><svg aria-hidden="true" viewBox="0 0 16 16"><path d={auto ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4 2.5 13 8l-9 5.5z'} /></svg></button>}
      {openPane && <IconButton icon="expand" size="sm" label="Open usage in a pane" title="Open usage in a pane" onClick={openPane} />}
      <IconButton icon={open ? 'chevron-down' : 'chevron-up'} size="sm" label={open ? 'Collapse usage' : 'Expand usage'} aria-expanded={open} aria-controls="sidebar-usage-body" onClick={toggle} />
    </div>
    {open && visible && <div id="sidebar-usage-body" role="region" aria-label="Usage views" aria-roledescription="carousel">
      {error ? <p role="status">Usage unavailable. Retrying…</p> : !data ? <p>Loading usage…</p> : <>
        <div className="usage-track" ref={rail} onScroll={event => {
          const track = event.currentTarget;
          if (!track.clientWidth) return;
          const snapped = Array.from(track.children).findIndex(page => Math.abs((page as HTMLElement).offsetLeft - track.scrollLeft) <= 1);
          if (snapped >= 0 && snapped !== index) pick(choices[snapped]);
        }}>
          {pages.map(({ key, account:selected, title },i) => {
            const shown = selected ? [selected] : accounts;
            return <div className="usage-page" key={key} role="group" aria-roledescription="slide" aria-label={title} aria-hidden={i !== index}>
              <div className="usage-caption"><strong>{title}</strong>{!i && <small>{busy}/{online} sessions active</small>}</div>
              {/* Charts render only near the visible slide; their boxes keep a fixed height so every slide is as tall as the tallest. */}
              {key === 'spend' ? <><div className="usage-chart">{Math.abs(i-index) <= 1 && <SpendCurves spend={spend} now={data.at} />}</div><div className="usage-legend">{spend.map((item, j) => <span key={item.provider}><i style={{ background:colors[j%colors.length] }} />{providerLabel(item.provider)} {dollars(item.total)}</span>)}</div></> : !accounts.length ? <small>No current weekly allowance readings.</small> : <div className="usage-chart" data-tall={key === 'curves' || undefined} data-overview={!i || undefined}>{!i ? <Meters accounts={accounts} now={data.at} label={label} /> : Math.abs(i-index) <= 1 && (key === 'curves' ? <FillingCurves all={accounts} now={data.at} activity={data.activity} /> : <Curves all={accounts} selected={selected} now={data.at} activity={selected ? selected.activity : data.activity} />)}</div>}
              {selected && <div className="usage-observed">{Math.abs(i-index) <= 1 && selected.points.length > 0 && <ObservedUsage points={selected.points} color={colors[accounts.indexOf(selected) % colors.length]} />}</div>}
              {/* The combined curves use a compact legend so the chart gets the room. */}
              {!i ? null : key === 'curves' ? <div className="usage-legend">{accounts.map((a,j) => <span key={id(a)} title={`${label(a)}: resets ${resetTime(a.resetsAt)}`}><i style={{ background:colors[j%colors.length] }} />{label(a)} {legendUsage(a, data.at)}</span>)}</div> : shown.map(a => { const last = a.points.at(-1), pace = projectPace(a.points,a.resetsAt,data.at); return <div key={id(a)}><i style={{ background:colors[accounts.indexOf(a) % colors.length] }} />{label(a)}: {last?.percent.toFixed(1)}% · resets {resetTime(a.resetsAt)}{pace && <small>{forecast(pace,data.at)}</small>}</div>; })}
            </div>;
          })}
        </div>
      </>}
    </div>}
  </section>;
});


const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' }).format;
/** A full-size usage chart in real pixels: percent axis, day ticks, reset and now markers, curves with forecast, activity strip. */
function AxisChart({ accounts, now, activity, label, colorAt = 0 }: { accounts: Account[]; now: number; activity?: Bucket[]; label: (a: Account) => string; colorAt?: number }) {
  const box = React.useRef<HTMLDivElement>(null); const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const node = box.current; if (!node) return;
    const read = () => setSize(current => current.w === node.clientWidth && current.h === node.clientHeight ? current : { w: node.clientWidth, h: node.clientHeight });
    read(); const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined; observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  const { w, h } = size;
  const left = 44, right = 56, top = 10, strip = activity?.length ? 36 : 0, bottom = 24 + strip;
  const start = Math.min(now - WEEK, ...accounts.map(a => a.resetsAt - WEEK)), end = Math.max(now, ...accounts.map(a => a.resetsAt));
  const plotW = Math.max(1, w - left - right), plotH = Math.max(1, h - top - bottom);
  const x = (t: number) => left + plotW * Math.max(0, Math.min(1, (t - start) / (end - start)));
  const y = (pct: number) => top + plotH * (1 - Math.min(100, Math.max(0, pct)) / 100);
  const days: number[] = []; { const d = new Date(start); d.setHours(0, 0, 0, 0); for (let t = d.getTime() + 86_400_000; t < end; t += 86_400_000) days.push(t); }
  const resets = [...new Set(accounts.flatMap(a => [a.resetsAt - WEEK, a.resetsAt]))].filter(at => at > start && at < end);
  const peak = Math.max(1, ...(activity ?? []).map(b => b.total));
  return <div ref={box} className="axis-chart">{w > 0 && <svg width={w} height={h} role="img" aria-label="Weekly allowance over time, with forecast">
    {[0, 25, 50, 75, 100].map(level => <g key={level}><line x1={left} x2={left + plotW} y1={y(level)} y2={y(level)} stroke="var(--line)" strokeDasharray={level % 50 ? '2 3' : undefined} />
      <text x={left - 6} y={y(level)} dy="0.32em" textAnchor="end" className="axis-label">{level}%</text></g>)}
    {days.map((t, index) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top + plotH} y2={top + plotH + 4} stroke="var(--line-strong)" />
      {index % Math.max(1, Math.ceil(52 / Math.max(1, plotW / Math.max(1, days.length)))) === 0 && <text x={x(t)} y={top + plotH + 16} textAnchor="middle" className="axis-label">{dayLabel(t)}</text>}</g>)}
    {resets.map(at => <g key={`r${at}`}><line x1={x(at)} x2={x(at)} y1={top} y2={top + plotH} stroke="var(--line-strong)" strokeDasharray="4 3" /><text x={x(at) + 3} y={top + 9} className="axis-label">reset</text></g>)}
    <line x1={x(now)} x2={x(now)} y1={top} y2={top + plotH} stroke="var(--muted)" strokeDasharray="1 3" /><text x={x(now)} y={top + plotH - 4} textAnchor="middle" className="axis-label">now</text>
    {accounts.map((a, i) => { const last = a.points.at(-1), pace = projectPace(a.points, a.resetsAt, now), color = colors[(i + colorAt) % colors.length]; if (!last) return null;
      return <g key={id(a)}>
        {pace && <><polygon points={forecastBand(last, a.resetsAt, pace).map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} fill={color} fillOpacity=".18"><title>{forecast(pace, now)}</title></polygon>
          <line x1={x(last.at)} y1={y(last.percent)} x2={x(pace.runOutAt ?? a.resetsAt)} y2={y(pace.atReset)} stroke={color} strokeWidth="1.5" strokeDasharray="5 4" /></>}
        <polyline points={a.points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
        <circle cx={x(last.at)} cy={y(last.percent)} r="4" fill={color} stroke="var(--bg)" strokeWidth="1.5"><title>{label(a)}: {last.percent.toFixed(1)}%</title></circle>
        {pace && <text x={Math.min(left + plotW + 4, x(pace.runOutAt ?? a.resetsAt) + 4)} y={y(pace.atReset)} dy="0.32em" className="axis-label" fill={color}>{Math.round(Math.min(100, pace.atReset))}%</text>}
      </g>; })}
    {strip > 0 && <g>{activity!.map(b => { const bh = (strip - 10) * b.total / peak; return <rect key={b.at} x={x(b.at)} y={h - 4 - bh} width={Math.max(1, x(b.at + 3_600_000) - x(b.at) - .5)} height={bh} fill="var(--muted)" opacity=".55"><title>{resetTime(b.at)}: {Math.round(b.total).toLocaleString()} weighted tokens</title></rect>; })}
      <text x={left - 6} y={h - 8} textAnchor="end" className="axis-label">activity</text></g>}
  </svg>}</div>;
}

/** Pay-per-use spend in real pixels: a dollar axis, day ticks and one cumulative line per provider with its total. */
function SpendAxisChart({ spend, now }: { spend: Spend[]; now: number }) {
  const box = React.useRef<HTMLDivElement>(null); const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const node = box.current; if (!node) return;
    const read = () => setSize(current => current.w === node.clientWidth && current.h === node.clientHeight ? current : { w: node.clientWidth, h: node.clientHeight });
    read(); const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined; observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  const { w, h } = size;
  const left = 52, right = 140, top = 10, bottom = 24, start = now - WEEK;
  const plotW = Math.max(1, w - left - right), plotH = Math.max(1, h - top - bottom);
  const raw = Math.max(0.01, ...spend.map(s => s.total)); const stepBase = 10 ** Math.floor(Math.log10(raw / 4)); const step = [1, 2, 5, 10].map(n => n * stepBase).find(n => raw / n <= 5) ?? stepBase * 10;
  const top$ = Math.ceil(raw / step) * step; const ticks = Array.from({ length: Math.round(top$ / step) + 1 }, (_, i) => i * step);
  const x = (t: number) => left + plotW * Math.max(0, Math.min(1, (t - start) / (now - start)));
  const y = (v: number) => top + plotH * (1 - v / top$);
  const days: number[] = []; { const d = new Date(start); d.setHours(0, 0, 0, 0); for (let t = d.getTime() + 86_400_000; t < now; t += 86_400_000) days.push(t); }
  return <div ref={box} className="axis-chart">{w > 0 && <svg width={w} height={h} role="img" aria-label="Pay-per-use spend over the last seven days">
    {ticks.map(v => <g key={v}><line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={left - 6} y={y(v)} dy="0.32em" textAnchor="end" className="axis-label">{dollars(v)}</text></g>)}
    {days.map((t, index) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={top + plotH} stroke="var(--line)" strokeDasharray="2 3" />{index % Math.max(1, Math.ceil(52 / Math.max(1, plotW / Math.max(1, days.length)))) === 0 && <text x={x(t)} y={top + plotH + 16} textAnchor="middle" className="axis-label">{dayLabel(t)}</text>}</g>)}
    {spend.map((item, i) => { const color = colors[i % colors.length]; const points = [[start, 0], ...item.points.map(p => [p.at, p.total]), [now, item.total]];
      return <g key={item.provider}><polyline points={points.map(([t, v]) => `${x(t)},${y(v)}`).join(' ')} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
        <circle cx={x(now)} cy={y(item.total)} r="4" fill={color} stroke="var(--bg)" strokeWidth="1.5" />
        <text x={x(now) + 8} y={y(item.total)} dy="0.32em" className="axis-label" fill={color}>{providerLabel(item.provider)} {dollars(item.total)}</text></g>; })}
  </svg>}</div>;
}
export const USAGE_VIEW_ID = 'usage';
/** The usage panel as a pane: meters, all account curves, each account on its own and pay-per-use spend, at full size. */
export function UsagePane({ load }: { load: (signal: AbortSignal) => Promise<Snapshot> }) {
  const [data, setData] = React.useState<Snapshot>(), [error, setError] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController(); let timer: number;
    async function read() { try { const sample = await load(controller.signal); if (!controller.signal.aborted) { setData(sample); setError(false); } } catch { if (!controller.signal.aborted) setError(true); }
      if (!controller.signal.aborted) timer = window.setTimeout(read, 10000); }
    void read(); return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load]);
  if (error) return <div className="usage-pane"><p role="status">Usage unavailable. Retrying...</p></div>;
  if (!data) return <div className="usage-pane"><p>Loading usage...</p></div>;
  const accounts = data.accounts, spend = data.spend ?? [];
  const label = (a: Account) => { const siblings = accounts.filter(b => b.provider === a.provider); return providerLabel(a.provider) + (siblings.length > 1 ? ` ${siblings.indexOf(a) + 1}` : ''); };
  return <div className="usage-pane">
    {accounts.length ? <>
      <section className="usage-pane-section"><h3>Weekly allowances</h3><Meters accounts={accounts} now={data.at} label={label} /></section>
      <section className="usage-pane-section usage-pane-curves"><h3>Account curves</h3><AxisChart accounts={accounts} now={data.at} activity={data.activity} label={label} />
        <div className="usage-legend">{accounts.map((a, j) => <span key={id(a)}><i style={{ background: colors[j % colors.length] }} />{label(a)} {legendUsage(a, data.at)} · resets {resetTime(a.resetsAt)}</span>)}</div></section>
      <div className="usage-pane-grid">{accounts.map((a, j) => { const pace = projectPace(a.points, a.resetsAt, data.at); return <section key={id(a)} className="usage-pane-section"><h3><i style={{ background: colors[j % colors.length] }} />{label(a)}</h3>
        <AxisChart accounts={[a]} now={data.at} label={label} colorAt={j} />
        <p className="usage-pane-facts">{a.points.at(-1)?.percent.toFixed(1)}% used · resets {resetTime(a.resetsAt)}{pace && ` · ${forecast(pace, data.at)}`}</p>
        </section>; })}</div>
    </> : <p>No current weekly allowance readings.</p>}
    {spend.length > 0 && <section className="usage-pane-section usage-pane-spend"><h3>Pay-per-use spend, last 7 days</h3><SpendAxisChart spend={spend} now={data.at} />
      <div className="usage-legend">{spend.map((item, j) => <span key={item.provider}><i style={{ background: colors[j % colors.length] }} />{providerLabel(item.provider)} {dollars(item.total)}</span>)}</div></section>}
  </div>;
}
