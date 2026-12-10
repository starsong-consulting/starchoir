import type { CapabilityDefinition, JsonObjectSchema, JsonSchemaProperty, SideEffectClass, ToolExecutionContext } from '@starsong/agentic-toolkit/types';

export const text = { type: 'string', minLength: 1 } as const satisfies JsonSchemaProperty;
export const uuid = { type: 'string', format: 'uuid' } as const satisfies JsonSchemaProperty;
export const count = (minimum: number) => ({ type: 'integer', minimum }) as const satisfies JsonSchemaProperty;
export const object = (properties: Record<string, JsonSchemaProperty>, required: string[] = []): JsonObjectSchema => ({ type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) });

/** A reply shown as prose. Pi gets the text; native harnesses get the details with the text included. */
export class TextReply {
  constructor(readonly text: string, readonly details: Record<string, unknown>) {}
}

export type Args = Record<string, any>;
export function capability(name: string, title: string, sideEffects: SideEffectClass, description: string, inputSchema: JsonObjectSchema, run: (args: Args, ctx: ToolExecutionContext) => unknown): CapabilityDefinition {
  return {
    name, title, description, inputSchema, sideEffects,
    category: 'coordination', requiredPermission: `starchoir:${name}`, credentialOwner: 'none', contentTrust: 'untrusted_external',
    async execute(args, ctx) {
      const value = await run(args, ctx);
      if (value instanceof TextReply) return { content: [{ type: 'text', text: value.text }], data: { ...value.details, text: value.text } };
      return { content: [{ type: 'text', text: JSON.stringify(value) }], data: value };
    },
  };
}

