// Abort stalled requests, not slow transfers that are still making progress.
export async function fetchJsonResponse<T>(url: string, options: RequestInit, signal: AbortSignal, idleMs = 45_000): Promise<{ response: Response; value?: T }> {
  const timeout = new AbortController(); let timer: ReturnType<typeof setTimeout>;
  const reset = () => { clearTimeout(timer); timer = setTimeout(() => timeout.abort(), idleMs); }; reset();
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.any([signal, timeout.signal]) }); reset();
    if (response.status === 304) return { response };
    if (!response.body) return { response, value: response.ok ? await response.json() as T : await response.json().catch(() => undefined) as T | undefined };
    const reader = response.body.getReader(); const decoder = new TextDecoder(); const parts: string[] = [];
    try { while (true) { const result = await reader.read(); if (result.done) break; reset(); parts.push(decoder.decode(result.value, { stream: true })); } parts.push(decoder.decode()); }
    finally { reader.releaseLock(); }
    // Error responses (for example a 503 under load) may carry no JSON body.
    const text = parts.join(''); if (!response.ok) { try { return { response, value: JSON.parse(text) as T }; } catch { return { response }; } }
    return { response, value: JSON.parse(text) as T };
  } finally { clearTimeout(timer!); }
}
const FALLBACK_REASONS: Record<number, string> = { 401: 'Sign in again to continue.', 429: 'Too many requests. Wait a moment and try again.', 503: 'The coordinator is busy. It will retry shortly.' };
/** The server's stated reason for a failed request, or a plain fallback when it gave none. */
export function requestFailure(status: number, body: unknown) {
  const value = body && typeof body === 'object' ? body as { status?: unknown; error?: unknown } : {};
  const reason = typeof value.status === 'string' ? value.status : typeof value.error === 'string' ? value.error : undefined;
  return reason ?? FALLBACK_REASONS[status] ?? `The coordinator could not complete the request (HTTP ${status}).`;
}
