// Decodes an audio file once per version and hands the signal to a worker that derives the waveform and spectrogram.
import { analysisPlan, weightedCache } from './audio-math.ts';
import type { Spectrogram } from './audio-spectrum.ts';
import type { AudioWorkRequest, AudioWorkResult } from './audio-worker.ts';

export const PEAK_COLUMNS = 8192;
/** Files above this are not fetched for analysis: 128 MiB, or 32 MiB on a phone. */
export const analysisBytes = (compact: boolean) => (compact ? 32 : 128) * 1024 * 1024;
export interface AudioPeaks { peaks: Float32Array[]; sampleRate: number }
/** The visual cannot be made for this file; the message says why. Other errors may succeed on a retry. */
export class AnalysisUnavailable extends Error {}

type Request = AudioWorkRequest extends infer R ? R extends unknown ? Omit<R, 'id' | 'budget'> : never : never;
let worker: Worker | undefined; let sequence = 0;
const calls = new Map<number, { resolve: (result: AudioWorkResult) => void; reject: (error: Error) => void }>();
function work(request: Request, compact: boolean, transfer: Transferable[] = []) {
  if (!worker) {
    const created = worker = new Worker(new URL('./audio-worker.ts', import.meta.url), { type: 'module' });
    created.onmessage = (event: MessageEvent<AudioWorkResult>) => { const call = calls.get(event.data.id); calls.delete(event.data.id); if (event.data.error) call?.reject(new Error(event.data.error)); else call?.resolve(event.data); };
    created.onerror = () => { created.terminate(); if (worker === created) worker = undefined; for (const call of calls.values()) call.reject(new Error('Audio analysis failed.')); calls.clear(); };
  }
  const id = ++sequence;
  return new Promise<AudioWorkResult>((resolve, reject) => { calls.set(id, { resolve, reject }); worker!.postMessage({ ...request, id, budget: compact ? 8_000_000 : 32_000_000 }, transfer); });
}

// Decoding holds the whole file and its samples in memory, so few files decode at once.
let decoding = 0; const waiting: (() => void)[] = [];
async function queued<T>(limit: number, task: () => Promise<T>) {
  if (decoding >= limit) await new Promise<void>(resolve => waiting.push(resolve)); else decoding++;
  try { return await task(); } finally { const next = waiting.shift(); if (next) next(); else decoding--; }
}

async function ingest(src: string, duration: number, compact: boolean): Promise<AudioPeaks> {
  const plan = analysisPlan(duration, compact); if ('reason' in plan) throw new AnalysisUnavailable(plan.reason);
  const limit = analysisBytes(compact); const tooLarge = () => new AnalysisUnavailable(`No waveform: this file is larger than ${limit / 1024 / 1024} MiB.`);
  const channels = await queued(compact ? 1 : 2, async () => {
    const response = await fetch(src, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('The waveform could not be loaded.');
    if (Number(response.headers.get('content-length')) > limit) { void response.body?.cancel(); throw tooLarge(); }
    const bytes = await response.arrayBuffer(); if (bytes.byteLength > limit) throw tooLarge();
    // An offline context at the planned rate makes the browser resample while it decodes.
    const buffer = await new OfflineAudioContext(1, 1, plan.sampleRate).decodeAudioData(bytes).catch(() => { throw new AnalysisUnavailable('No waveform: this browser could not decode the file.'); });
    return Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel).slice());
  });
  const result = await work({ kind: 'peaks', key: src, channels, sampleRate: plan.sampleRate, columns: PEAK_COLUMNS }, compact, channels.map(channel => channel.buffer));
  return { peaks: result.peaks!, sampleRate: plan.sampleRate };
}

function cached<T>(cache: ReturnType<typeof weightedCache<Promise<T>>>, key: string, make: () => Promise<T>) {
  let pending = cache.get(key);
  if (!pending) {
    const created = pending = make(); cache.set(key, created);
    created.catch(error => { if (!(error instanceof AnalysisUnavailable) && cache.get(key) === created) cache.delete(key); });
  }
  return pending;
}
const peaks = weightedCache<Promise<AudioPeaks>>(64), spectrograms = weightedCache<Promise<Spectrogram>>(24);

/** Waveform peaks for a playback URL, which names one version of one file. `duration` comes from the media element. */
export function loadPeaks(src: string, duration: number, compact: boolean) { return cached(peaks, src, () => ingest(src, duration, compact)); }

export function loadSpectrogram(src: string, duration: number, compact: boolean) {
  return cached(spectrograms, src, async () => {
    const { sampleRate } = await loadPeaks(src, duration, compact);
    // The window spans about 46 ms at every rate; a phone gets half the columns and rows.
    const request: Request = { kind: 'spectrogram', key: src, options: { fftSize: 2048 * sampleRate / 44100, columns: compact ? 1024 : 2048, rows: compact ? 128 : 256 } };
    let result = await work(request, compact);
    // The worker keeps only the most recent signals; an older file is decoded again.
    if (!result.spectrogram) { await ingest(src, duration, compact); result = await work(request, compact); }
    if (!result.spectrogram) throw new Error('Audio analysis failed.');
    return result.spectrogram;
  });
}
