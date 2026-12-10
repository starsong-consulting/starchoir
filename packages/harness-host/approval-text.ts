import { createHash } from 'node:crypto';

const escape = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
export function displayJson(value: unknown) {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, escape);
}
// Keeps line breaks and tabs readable while exposing controls and invisible or bidi characters.
export function displayText(value: string) {
  return value.replace(/[\x00-\x08\x0b-\x1f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, escape);
}

// The dashboard question carries a bounded preview; anything longer travels whole as
// the request body, and the operator's decision applies to that exact full text.
export function approvalText(header: string, body: string, full = `${header}\n${body}`) {
  if (header.length + 1 + body.length <= 2048) return { description: `${header}\n${body}` };
  const prefix = `${header.slice(0, 512)}\nPartial preview. Allow once sends the FULL input. Inspect the complete request below. SHA-256 of the complete request: ${createHash('sha256').update(full).digest('hex')}\n`;
  return { full, description: `${prefix}${body.slice(0, 1100)}\n[... omitted ...]\n${body.slice(-200)}` };
}
