const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
export function providerDiagnostic(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  let text = value.slice(0, 32_768).trim();
  const start = text.indexOf('{');
  if (start >= 0) {
    try {
      const body = object(JSON.parse(text.slice(start))); const error = object(body?.error) ?? body;
      if (typeof error?.message !== 'string') return;
      const status = /^\s*([45]\d\d)\b/.exec(text.slice(0, start))?.[1]; text = `${status ? `HTTP ${status}: ` : ''}${error.message}`;
    } catch { text = text.slice(0, start).trim(); }
  }
  // Provider validation bodies can contain entire requests. Never relay those payloads.
  if (/["'](?:messages|input|contents|request|prompt|thinking|signature)["']\s*:/i.test(text)) return;
  text = text.split(/(?:^|\n)\s*(?:at\s|(?:request|response)(?:\s+(?:body|headers|data|payload))?\s*:|(?:headers|body)\s*:)/i)[0];
  text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  text = text.replace(/https?:\/\/[^\s<>"']+/gi, address => { try { return new URL(address).origin; } catch { return '[redacted URL]'; } });
  text = text.replace(/-----BEGIN[^-]*PRIVATE KEY-----[\s\S]*?-----END[^-]*PRIVATE KEY-----/g, '[redacted private key]')
    .replace(/\bBearer\s+[^\s,"';]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:authorization|cookie|set-cookie)["']?\s*:[^\n]*/gi, '[redacted header]')
    .replace(/\b((?:(?:api[_ -]?)?key|(?:(?:access|refresh|session|csrf)[_ -]?)?token|password|(?:client[_ -]?)?secret)(?:\s+(?:provided|supplied|value|is))?["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '$1[redacted]')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[A-Za-z0-9_.-]+/g, '[redacted]')
    .replace(/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted account]')
    .replace(/[A-Za-z0-9_+\/=-]{24,}/g, '[redacted]');
  // Semicolon suffixes can contain unstructured provider debug payloads.
  const result = text.split(';', 1)[0].trim().slice(0, 1000); return result || undefined;
}
