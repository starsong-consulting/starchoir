import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalyzer } from '../apps/web/src/audio-math.ts';
import { fft, frequencyPosition, spectrogram, spectrogramPixels } from '../apps/web/src/audio-spectrum.ts';

const sine = (hz: number, sampleRate: number, seconds: number, amplitude = 1) => Float32Array.from({ length: sampleRate * seconds }, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / sampleRate));

test('the FFT puts a sine in its own bin', () => {
  const real = Float32Array.from({ length: 64 }, (_, i) => Math.cos(2 * Math.PI * 8 * i / 64)), imaginary = new Float32Array(64);
  fft(real, imaginary);
  const magnitudes = Array.from(real, (value, i) => Math.hypot(value, imaginary[i]));
  assert.ok(Math.abs(magnitudes[8] - 32) < 1e-3 && Math.abs(magnitudes[56] - 32) < 1e-3);
  assert.ok(magnitudes.every((value, i) => i === 8 || i === 56 || value < 1e-3));
});

test('a sine shows as one bright row at its frequency on the log axis, at its level in dB', () => {
  for (const [hz, sampleRate, fftSize] of [[1000, 44100, 2048], [5000, 22050, 1024], [110, 44100, 2048]]) {
    const result = spectrogram(sine(hz, sampleRate, 2), sampleRate, { fftSize, columns: 64, rows: 256 });
    assert.deepEqual([result.columns, result.rows, result.minHz, result.maxHz], [64, 256, 40, sampleRate / 2]);
    for (const column of [8, 32, 56]) {
      let peak = 0; for (let row = 0; row < result.rows; row++) if (result.data[row * result.columns + column] > result.data[peak * result.columns + column]) peak = row;
      // Row 0 is the top of the axis; a row spans 1/256 of it, and an FFT bin is wider than that in the bass.
      const position = 1 - (peak + .5) / result.rows;
      assert.ok(Math.abs(position - frequencyPosition(hz, result.minHz, result.maxHz)) <= (hz < 200 ? 6 : 1.5) / result.rows, `${hz} Hz peaked at row ${peak}`);
      assert.ok(result.data[peak * result.columns + column] >= 250, `${hz} Hz level ${result.data[peak * result.columns + column]}`);
      // Two octaves away the row is at the floor.
      const far = Math.round((1 - frequencyPosition(hz * 4 < result.maxHz ? hz * 4 : hz / 4, result.minHz, result.maxHz)) * result.rows);
      assert.ok(result.data[far * result.columns + column] < 40, `${hz} Hz leaked ${result.data[far * result.columns + column]} into row ${far}`);
    }
  }
  // A tenth of full scale is 20 dB down: 20 of the 90 dB range. A Hann window reads up to 1.4 dB (4 steps) low between two bins.
  const quiet = spectrogram(sine(1000, 44100, 1, .1), 44100, { fftSize: 2048, columns: 4, rows: 128 });
  assert.ok(Math.abs(Math.max(...quiet.data) - 255 * (1 - 20 / 90)) <= 5, `level ${Math.max(...quiet.data)}`);
});

test('the work is bounded by the output size, and a short clip gets fewer columns', () => {
  assert.equal(spectrogram(new Float32Array(1024), 44100, { fftSize: 2048, columns: 2048, rows: 8 }).columns, 2);
  const long = spectrogram(new Float32Array(44100 * 60), 44100, { fftSize: 2048, columns: 32, rows: 8 });
  assert.equal(long.data.length, 32 * 8);
  assert.ok(long.data.every(value => value === 0));
});

test('the colormap runs from near black to pale yellow', () => {
  const pixels = spectrogramPixels({ columns: 3, rows: 1, minHz: 40, maxHz: 22050, floorDb: -90, data: Uint8Array.from([0, 128, 255]) });
  assert.deepEqual([...pixels.subarray(0, 4)], [0, 0, 4, 255]);
  assert.deepEqual([...pixels.subarray(8, 12)], [252, 253, 191, 255]);
  const luminance = (at: number) => pixels[at] * .2126 + pixels[at + 1] * .7152 + pixels[at + 2] * .0722;
  assert.ok(luminance(0) < luminance(4) && luminance(4) < luminance(8));
});

test('the analyzer drops the oldest signal past its budget, so its spectrogram needs a new decode', () => {
  const analyzer = createAnalyzer(3000); const options = { fftSize: 256, columns: 8, rows: 16 };
  analyzer.ingest('a', [sine(1000, 8000, .25)], 8000, 16); analyzer.ingest('b', [sine(1000, 8000, .25)], 8000, 16);
  assert.equal(analyzer.spectrogram('a', options), undefined);
  assert.equal(analyzer.spectrogram('b', options)?.data.length, 8 * 16);
});
