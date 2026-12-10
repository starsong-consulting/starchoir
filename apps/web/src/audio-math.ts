// Pure signal math for the audio visuals (AudioVisual.tsx, audio-worker.ts). No DOM, so it runs in a worker and in node.
import { spectrogram, type SpectrogramOptions } from './audio-spectrum.ts';

export function mixToMono(channels: readonly Float32Array[]) {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(channels[0].length);
  for (const channel of channels) for (let i = 0; i < mono.length; i++) mono[i] += channel[i];
  for (let i = 0; i < mono.length; i++) mono[i] /= channels.length;
  return mono;
}

/** The lowest and highest sample of each column, interleaved as [min, max, min, max, ...]. */
export function extractPeaks(samples: Float32Array, columns: number) {
  const count = Math.max(1, Math.min(columns, samples.length)); const peaks = new Float32Array(count * 2);
  for (let column = 0; column < count; column++) {
    const end = Math.floor((column + 1) * samples.length / count); let min = Infinity, max = -Infinity;
    for (let i = Math.floor(column * samples.length / count); i < end; i++) { const value = samples[i]; if (value < min) min = value; if (value > max) max = value; }
    peaks[column * 2] = min === Infinity ? 0 : min; peaks[column * 2 + 1] = max === -Infinity ? 0 : max;
  }
  return peaks;
}

/** Peaks for another column count: narrower merges columns, wider repeats them. */
export function resamplePeaks(peaks: Float32Array, columns: number) {
  const source = peaks.length / 2; const result = new Float32Array(columns * 2);
  for (let column = 0; column < columns; column++) {
    const start = Math.floor(column * source / columns), end = Math.max(start + 1, Math.floor((column + 1) * source / columns));
    let min = Infinity, max = -Infinity;
    for (let i = start; i < end; i++) { if (peaks[i * 2] < min) min = peaks[i * 2]; if (peaks[i * 2 + 1] > max) max = peaks[i * 2 + 1]; }
    result[column * 2] = min; result[column * 2 + 1] = max;
  }
  return result;
}

/** The time under a pointer at `x` in a track `width` wide that shows `duration` seconds. */
export function seekTime(x: number, width: number, duration: number) {
  if (!(width > 0) || !(duration > 0)) return 0;
  return Math.min(duration, Math.max(0, x / width * duration));
}

/** Where a key moves the playhead, or undefined for a key that does not seek. */
export function keySeekTime(key: string, time: number, duration: number, shift = false) {
  const step = shift ? 30 : 5;
  const next = key === 'ArrowLeft' || key === 'ArrowDown' ? time - step : key === 'ArrowRight' || key === 'ArrowUp' ? time + step
    : key === 'PageDown' ? time - duration / 10 : key === 'PageUp' ? time + duration / 10 : key === 'Home' ? 0 : key === 'End' ? duration : undefined;
  return next === undefined ? undefined : Math.min(duration, Math.max(0, next));
}

export function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds)); const hours = Math.floor(whole / 3600), minutes = Math.floor(whole % 3600 / 60);
  const tail = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
}

export type AnalysisPlan = { sampleRate: number } | { reason: string };
/** The rate to decode at so the mono signal stays within a sample budget; a phone gets a quarter of it and at most 22.05 kHz. */
export function analysisPlan(duration: number, compact: boolean): AnalysisPlan {
  const budget = compact ? 8_000_000 : 32_000_000;
  const sampleRate = (compact ? [22050, 11025] : [44100, 22050, 11025]).find(rate => duration * rate <= budget);
  return sampleRate ? { sampleRate } : { reason: `No waveform: this file is longer than ${Math.floor(budget / 11025 / 60)} minutes.` };
}

/** A least-recently-used cache bounded by total weight. The newest entry is kept even when it alone exceeds the limit. */
export function weightedCache<V>(limit: number, weigh: (value: V) => number = () => 1) {
  const entries = new Map<string, V>(); let total = 0;
  const remove = (key: string) => { const value = entries.get(key); if (value === undefined) return; total -= weigh(value); entries.delete(key); };
  return {
    get(key: string) { const value = entries.get(key); if (value !== undefined) { entries.delete(key); entries.set(key, value); } return value; },
    set(key: string, value: V) {
      remove(key); entries.set(key, value); total += weigh(value);
      for (const oldest of entries.keys()) { if (total <= limit || oldest === key) break; remove(oldest); }
    },
    delete: remove,
    get size() { return entries.size; },
  };
}

/** Keeps decoded signals within a sample budget and derives the visuals from them. Runs inside the worker. */
export function createAnalyzer(budget: number) {
  const signals = weightedCache<{ samples: Float32Array; sampleRate: number }>(budget, signal => signal.samples.length);
  return {
    ingest(key: string, channels: Float32Array[], sampleRate: number, columns: number) {
      const samples = mixToMono(channels); signals.set(key, { samples, sampleRate });
      return (channels.length === 2 ? channels : [samples]).map(channel => extractPeaks(channel, columns));
    },
    /** Undefined when the signal was evicted: the caller decodes the file again. */
    spectrogram(key: string, options: SpectrogramOptions) {
      const signal = signals.get(key);
      return signal && spectrogram(signal.samples, signal.sampleRate, options);
    },
  };
}
