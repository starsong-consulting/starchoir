// Short-time Fourier analysis for the audio spectrogram. Pure, so it runs in a worker and in node.

/** In-place radix-2 FFT; the length must be a power of two. */
export function fft(real: Float32Array, imaginary: Float32Array) {
  const size = real.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const r = real[i]; real[i] = real[j]; real[j] = r; const m = imaginary[i]; imaginary[i] = imaginary[j]; imaginary[j] = m; }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = -2 * Math.PI / length; const stepR = Math.cos(angle), stepI = Math.sin(angle); const half = length >> 1;
    for (let start = 0; start < size; start += length) {
      let wr = 1, wi = 0;
      for (let k = 0; k < half; k++) {
        const a = start + k, b = a + half;
        const tr = real[b] * wr - imaginary[b] * wi, ti = real[b] * wi + imaginary[b] * wr;
        real[b] = real[a] - tr; imaginary[b] = imaginary[a] - ti; real[a] += tr; imaginary[a] += ti;
        const next = wr * stepR - wi * stepI; wi = wr * stepI + wi * stepR; wr = next;
      }
    }
  }
}

export interface SpectrogramOptions { fftSize: number; columns: number; rows: number; minHz?: number; floorDb?: number }
export interface Spectrogram { columns: number; rows: number; minHz: number; maxHz: number; floorDb: number; /** Row-major from the highest frequency down; 0 is the floor, 255 is full scale. */ data: Uint8Array }

/** Where a frequency sits on the log axis: 0 at the bottom, 1 at the top. */
export function frequencyPosition(hz: number, minHz: number, maxHz: number) { return Math.log(hz / minHz) / Math.log(maxHz / minHz); }

/**
 * Short-time Fourier magnitudes in dB relative to a full-scale sine, on a log-frequency axis.
 * A long signal is sampled at one frame per column, so the work is bounded by the output size, not the duration.
 */
export function spectrogram(samples: Float32Array, sampleRate: number, options: SpectrogramOptions): Spectrogram {
  const { fftSize, rows } = options; const floorDb = options.floorDb ?? -90; const maxHz = sampleRate / 2; const minHz = Math.min(options.minHz ?? 40, maxHz / 2);
  const columns = Math.max(1, Math.min(options.columns, Math.ceil(samples.length / (fftSize / 4))));
  const window = new Float32Array(fftSize); let gain = 0;
  for (let i = 0; i < fftSize; i++) { window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / fftSize); gain += window[i]; }
  // Each row covers a band of FFT bins; a band narrower than a bin interpolates between its neighbors.
  const bands = new Float64Array(rows * 2); const binHz = sampleRate / fftSize;
  for (let row = 0; row < rows; row++) {
    const top = rows - row;
    bands[row * 2] = minHz * (maxHz / minHz) ** ((top - 1) / rows) / binHz; bands[row * 2 + 1] = minHz * (maxHz / minHz) ** (top / rows) / binHz;
  }
  const real = new Float32Array(fftSize), imaginary = new Float32Array(fftSize), magnitude = new Float32Array(fftSize / 2 + 1);
  const data = new Uint8Array(columns * rows);
  for (let column = 0; column < columns; column++) {
    const start = Math.round((column + .5) * samples.length / columns - fftSize / 2);
    for (let i = 0; i < fftSize; i++) { const at = start + i; real[i] = at >= 0 && at < samples.length ? samples[at] * window[i] : 0; imaginary[i] = 0; }
    fft(real, imaginary);
    for (let bin = 0; bin < magnitude.length; bin++) magnitude[bin] = Math.hypot(real[bin], imaginary[bin]) * 2 / gain;
    for (let row = 0; row < rows; row++) {
      const low = bands[row * 2], high = Math.min(bands[row * 2 + 1], magnitude.length - 1); let value = 0;
      if (Math.floor(high) < Math.ceil(low)) { const center = (low + high) / 2, bin = Math.floor(center), mix = center - bin; value = magnitude[bin] * (1 - mix) + magnitude[Math.min(bin + 1, magnitude.length - 1)] * mix; }
      else for (let bin = Math.ceil(low); bin <= high; bin++) if (magnitude[bin] > value) value = magnitude[bin];
      const db = value > 0 ? 20 * Math.log10(value) : floorDb;
      data[row * columns + column] = Math.round(255 * Math.min(1, Math.max(0, 1 - db / floorDb)));
    }
  }
  return { columns, rows, minHz, maxHz, floorDb, data };
}

const magma = [[0, 0, 4], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122], [229, 80, 100], [251, 135, 97], [254, 194, 135], [252, 253, 191]];
/** RGBA pixels for a spectrogram, colored with the magma map. */
export function spectrogramPixels(spectrum: Spectrogram) {
  const pixels = new Uint8ClampedArray(spectrum.data.length * 4);
  for (let i = 0; i < spectrum.data.length; i++) {
    const at = spectrum.data[i] / 255 * (magma.length - 1), index = Math.min(magma.length - 2, Math.floor(at)), mix = at - index;
    for (let channel = 0; channel < 3; channel++) pixels[i * 4 + channel] = magma[index][channel] + (magma[index + 1][channel] - magma[index][channel]) * mix;
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}
