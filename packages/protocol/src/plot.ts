import { z } from 'zod';

export const PLOT_TOOL = 'plot_graph';
export const MAX_PLOT_BYTES = 20 * 1024;
const coordinate = z.number().min(-1e150).max(1e150);
const point = z.tuple([z.union([coordinate, z.string().min(1).max(100)]), coordinate]);
const isoDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const plotSeries = z.object({
  name: z.string().min(1).max(48),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  points: z.array(point).min(1).max(1000),
}).strict();

export const plotSpec = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(160),
  kind: z.enum(['line', 'area', 'scatter', 'bar']),
  xKind: z.enum(['number', 'date', 'category']),
  xLabel: z.string().max(80).optional(),
  yLabel: z.string().max(80).optional(),
  yScale: z.enum(['linear', 'log']).default('linear'),
  series: z.array(plotSeries).min(1).max(8),
}).strict().superRefine((value, context) => {
  let total = 0;
  const names = new Set<string>();
  const categories = new Set<string>();
  value.series.forEach((series, seriesIndex) => {
    if (names.has(series.name)) context.addIssue({ code: 'custom', path: ['series', seriesIndex, 'name'], message: 'Series names must be unique.' });
    names.add(series.name);
    total += series.points.length;
    series.points.forEach(([x, y], pointIndex) => {
      if (value.xKind === 'number' && typeof x !== 'number') context.addIssue({ code: 'custom', path: ['series', seriesIndex, 'points', pointIndex, 0], message: 'Numeric x values must be numbers.' });
      if (value.xKind === 'date' && (typeof x !== 'string' || !isoDate.test(x) || !Number.isFinite(Date.parse(x)))) context.addIssue({ code: 'custom', path: ['series', seriesIndex, 'points', pointIndex, 0], message: 'Use YYYY-MM-DD or an ISO timestamp with a time zone.' });
      if (value.xKind === 'category' && typeof x !== 'string') context.addIssue({ code: 'custom', path: ['series', seriesIndex, 'points', pointIndex, 0], message: 'Categorical x values must be strings.' });
      if (value.xKind === 'category' && typeof x === 'string') categories.add(x);
      if (value.yScale === 'log' && y < 1e-150) context.addIssue({ code: 'custom', path: ['series', seriesIndex, 'points', pointIndex, 1], message: 'Log-scaled y values must be positive and at least 1e-150.' });
    });
  });
  if (total > 1000) context.addIssue({ code: 'custom', path: ['series'], message: 'Graphs are limited to 1,000 data points.' });
  if (categories.size > 80) context.addIssue({ code: 'custom', path: ['series'], message: 'Categorical graphs are limited to 80 distinct x values.' });
});
export type PlotSpec = z.infer<typeof plotSpec>;

export function parsePlotSpec(text: string): PlotSpec | undefined {
  if (text.length > MAX_PLOT_BYTES) return;
  try {
    const result = plotSpec.safeParse(JSON.parse(text));
    return result.success ? result.data : undefined;
  } catch { return undefined; }
}
