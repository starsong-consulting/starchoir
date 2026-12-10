import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { MAX_PLOT_BYTES, PLOT_TOOL, plotSpec, type PlotSpec } from '../../protocol/src/plot.ts';

export function serializePlot(spec: PlotSpec) {
  const text = JSON.stringify(spec);
  // Tool details carry the plot as a JSON string inside a bounded frame.
  return Buffer.byteLength(JSON.stringify(text)) <= MAX_PLOT_BYTES ? text : undefined;
}

const xValue = Type.Union([Type.Number(), Type.String({ minLength: 1, maxLength: 100 })]);
// Type.Tuple emits an array-valued `items`, which draft 2020-12 providers reject.
const point = Type.Array(xValue, { minItems: 2, maxItems: 2, prefixItems: [xValue, Type.Number()] });

export function plotGraphTool(pi: ExtensionAPI) {
  if (typeof pi.registerTool !== 'function') return;
  pi.registerTool({
    name: PLOT_TOOL,
    label: 'Plot graph',
    description: 'Create an interactive graph directly in the Starchoir session view. Use this instead of representing data as text or a static image. Supports line, area, scatter, and bar charts with numeric, date, or categorical x values; multiple series; hover readouts; legend toggles; and zoom controls. Each point is [x, y]. Keep the total input under 20 KiB and at most 1,000 points.',
    parameters: Type.Object({
      version: Type.Literal(1),
      title: Type.String({ minLength: 1, maxLength: 160 }),
      kind: Type.Union([Type.Literal('line'), Type.Literal('area'), Type.Literal('scatter'), Type.Literal('bar')]),
      xKind: Type.Union([Type.Literal('number'), Type.Literal('date'), Type.Literal('category')]),
      xLabel: Type.Optional(Type.String({ maxLength: 80 })),
      yLabel: Type.Optional(Type.String({ maxLength: 80 })),
      yScale: Type.Optional(Type.Union([Type.Literal('linear'), Type.Literal('log')])),
      series: Type.Array(Type.Object({
        name: Type.String({ minLength: 1, maxLength: 48 }),
        color: Type.Optional(Type.String({ pattern: '^#[0-9a-fA-F]{6}$' })),
        points: Type.Array(point, { minItems: 1, maxItems: 1000 }),
      }), { minItems: 1, maxItems: 8 }),
    }),
    execute: async (_id, params) => {
      const parsed = plotSpec.safeParse(params);
      if (!parsed.success) return { content: [{ type: 'text', text: `Cannot plot this graph: ${parsed.error.issues[0]?.message ?? 'invalid data'}` }], details: undefined, isError: true };
      const spec = parsed.data;
      if (!serializePlot(spec)) return { content: [{ type: 'text', text: 'Cannot plot this graph: reduce the data to fit within 20 KiB.' }], details: undefined, isError: true };
      const points = spec.series.reduce((sum, item) => sum + item.points.length, 0);
      return {
        content: [{ type: 'text', text: `Interactive graph ready: ${spec.title} (${points} points across ${spec.series.length} series).` }],
        details: { points, series: spec.series.length },
      };
    },
  });
}
