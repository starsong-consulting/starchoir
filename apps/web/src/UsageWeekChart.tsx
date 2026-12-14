import React from 'react';
import type { UsageHistory } from '../../../packages/protocol/src/usage.ts';
import { forecastBand, forecastRange, type PaceProjection } from './usage-pace.ts';

const WEEK = 7 * 86_400_000;
const HOUR = 3_600_000;
const W = 300, LINE_H = 64, BAR_H = 26;
const compact = (value: number) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** The account's week: allowance used (line, with the projection dashed) above hourly activity, this session highlighted. */
export function UsageWeekChart({ history, projection, now }: { history: UsageHistory; projection?: PaceProjection; now: number }) {
  const start = history.resetsAt - WEEK;
  const x = (at: number) => Math.max(0, Math.min(W, (at - start) / WEEK * W));
  const y = (percent: number) => LINE_H - Math.min(100, Math.max(0, percent)) / 100 * (LINE_H - 2) - 1;
  const [hover, setHover] = React.useState<number>();
  const points = history.points.filter(point => point.at >= start);
  const last = points.at(-1);
  const activity = history.activity.filter(bucket => bucket.at >= start);
  const peak = Math.max(1, ...activity.map(bucket => bucket.total));
  const projectionEnd = last && projection ? Math.min(projection.runOutAt ?? history.resetsAt, history.resetsAt) : undefined;
  const days = Array.from({ length: 7 }, (_, index) => start + index * 86_400_000);
  const nearest = (at: number) => points.reduce((best, point, index) => Math.abs(point.at - at) < Math.abs(points[best].at - at) ? index : best, 0);
  function track(event: React.PointerEvent<SVGSVGElement>) {
    if (!points.length) return;
    const box = event.currentTarget.getBoundingClientRect(); if (!box.width) return;
    setHover(nearest(start + (event.clientX - box.left) / box.width * WEEK));
  }
  const focus = hover === undefined ? undefined : points[hover];
  const mine = activity.reduce((sum, bucket) => sum + bucket.mine, 0), total = activity.reduce((sum, bucket) => sum + bucket.total, 0);
  return <figure className="usage-week-chart">
    <figcaption><span>This week</span><output aria-live="polite">{focus ? `${when(focus.at)} · ${focus.percent.toFixed(1)}%` : last ? `Now ${last.percent.toFixed(1)}%` : 'No readings yet'}</output></figcaption>
    <svg className="usage-week-line" viewBox={`0 0 ${W} ${LINE_H}`} preserveAspectRatio="none" role="img" aria-label={`Weekly allowance used, ${points.length} readings${last ? `, now ${last.percent.toFixed(1)}%` : ''}`} onPointerMove={track} onPointerLeave={() => setHover(undefined)}>
      {[0, 50, 100].map(level => <line key={level} className="usage-grid" x1="0" x2={W} y1={y(level)} y2={y(level)} vectorEffect="non-scaling-stroke" />)}
      {days.slice(1).map(day => <line key={day} className="usage-grid" x1={x(day)} x2={x(day)} y1="0" y2={LINE_H} vectorEffect="non-scaling-stroke" />)}
      <line className="usage-even-pace" x1="0" y1={y(0)} x2={W} y2={y(100)} vectorEffect="non-scaling-stroke"><title>Even pace: the whole allowance spread over the week</title></line>
      <line className="usage-now" x1={x(now)} x2={x(now)} y1="0" y2={LINE_H} vectorEffect="non-scaling-stroke" />
      {last && projection && <polygon className="usage-forecast-band" points={forecastBand(last, history.resetsAt, projection).map(p => `${x(p.at)},${y(p.percent)}`).join(' ')}><title>{forecastRange(projection)} at reset</title></polygon>}
      {last && projection && projectionEnd !== undefined && projectionEnd > last.at && <line className={`usage-projection${projection.runOutAt ? ' runs-out' : ''}`} x1={x(last.at)} y1={y(last.percent)} x2={x(projectionEnd)} y2={y(last.percent + projection.rate * (projectionEnd - last.at))} vectorEffect="non-scaling-stroke" />}
      {points.length > 1 && <polyline className="usage-used" points={points.map(point => `${x(point.at).toFixed(2)},${y(point.percent).toFixed(2)}`).join(' ')} vectorEffect="non-scaling-stroke" />}
      {focus && <line className="usage-crosshair" x1={x(focus.at)} x2={x(focus.at)} y1="0" y2={LINE_H} vectorEffect="non-scaling-stroke" />}
    </svg>
    <svg className="usage-week-bars" viewBox={`0 0 ${W} ${BAR_H}`} preserveAspectRatio="none" role="img" aria-label="Hourly token activity on this account, this session highlighted">
      {activity.map(bucket => {
        const left = x(bucket.at), width = Math.max(0.6, W * HOUR / WEEK - 0.4); const height = bucket.total / peak * BAR_H; const own = bucket.mine / peak * BAR_H;
        return <g key={bucket.at}><title>{`${when(bucket.at)}: ${compact(bucket.total)} weighted tokens${bucket.mine ? `, this session ${compact(bucket.mine)}` : ''}`}</title><rect className="usage-bar-all" x={left} width={width} y={BAR_H - height} height={height} />{own > 0 && <rect className="usage-bar-mine" x={left} width={width} y={BAR_H - own} height={own} />}</g>;
      })}
    </svg>
    <div className="usage-week-days" aria-hidden="true">{days.map(day => <span key={day}>{new Date(day).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>)}</div>
    <ul className="usage-week-legend">
      <li><i className="swatch-mine" />This session: {history.sessionPercent > 0 ? `about ${history.sessionPercent.toFixed(1)}% of the allowance` : mine > 0 ? 'some activity, no measured rise yet' : 'no activity this week'}{total > 0 && mine > 0 && ` (${Math.round(mine / total * 100)}% of tokens)`}</li>
      <li><i className="swatch-all" />All sessions on this account</li>
      <li><i className="swatch-pace" />Even pace</li>
      {projection && <li><i className="usage-forecast-band" />{projection.provisional ? 'Rough estimate' : 'Forecast range'}: {forecastRange(projection)} at reset</li>}
    </ul>
  </figure>;
}
