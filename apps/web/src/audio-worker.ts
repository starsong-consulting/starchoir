import { createAnalyzer } from './audio-math.ts';
import type { Spectrogram, SpectrogramOptions } from './audio-spectrum.ts';

export type AudioWorkRequest = { id: number; budget: number; key: string } & (
  { kind: 'peaks'; channels: Float32Array[]; sampleRate: number; columns: number } | { kind: 'spectrogram'; options: SpectrogramOptions });
export interface AudioWorkResult { id: number; peaks?: Float32Array[]; spectrogram?: Spectrogram; error?: string }

let analyzer: ReturnType<typeof createAnalyzer> | undefined;
self.onmessage = (event: MessageEvent<AudioWorkRequest>) => {
  const request = event.data; analyzer ??= createAnalyzer(request.budget);
  try {
    if (request.kind === 'peaks') { const peaks = analyzer.ingest(request.key, request.channels, request.sampleRate, request.columns); self.postMessage({ id: request.id, peaks } satisfies AudioWorkResult, { transfer: peaks.map(channel => channel.buffer) }); }
    else { const spectrogram = analyzer.spectrogram(request.key, request.options); self.postMessage({ id: request.id, spectrogram } satisfies AudioWorkResult, { transfer: spectrogram ? [spectrogram.data.buffer] : [] }); }
  } catch { self.postMessage({ id: request.id, error: 'Audio analysis failed.' } satisfies AudioWorkResult); }
};
