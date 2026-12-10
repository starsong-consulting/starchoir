import { MAX_COMMAND_FRAME } from './index.ts';

// Keep the individual messages verbatim, including multiline text and attachment paths.
export function humanPrompt(texts: readonly string[]) {
  return texts.length === 1 ? texts[0] : texts.map((text, index) => `Message ${index + 1}:\n${text}`).join('\n\n');
}

// Reserve room in the wire frame for the per-input command envelopes.
export function fitsHumanBatch(texts: readonly string[], frame = MAX_COMMAND_FRAME) {
  return new TextEncoder().encode(JSON.stringify(texts)).length + 768 * (texts.length + 1) <= frame;
}
