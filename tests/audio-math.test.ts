import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisPlan, createAnalyzer, extractPeaks, keySeekTime, mixToMono, resamplePeaks, seekTime, weightedCache } from '../apps/web/src/audio-math.ts';

const list = (values: Float32Array) => Array.from(values, value => Math.round(value * 1000) / 1000);

test('peaks hold the lowest and highest sample of each column', () => {
  const samples = Float32Array.from([0, .5, -.25, .1, .9, -1, .2, .3]);
  assert.deepEqual(list(extractPeaks(samples, 4)), [0, .5, -.25, .1, -1, .9, .2, .3]);
  assert.deepEqual(list(extractPeaks(samples, 2)), [-.25, .5, -1, .9]);
  // Uneven columns still cover every sample once, and a short signal gets no more columns than samples.
  assert.deepEqual(list(extractPeaks(Float32Array.from([1, -1, .5, .25, -.5]), 2)), [-1, 1, -.5, .5]);
  assert.deepEqual(list(extractPeaks(Float32Array.from([.4, -.4]), 100)), [.4, .4, -.4, -.4]);
  assert.deepEqual(list(extractPeaks(new Float32Array(0), 4)), [0, 0]);
});

test('peaks resample to a canvas width without losing an extreme, and a stereo file is averaged to mono', () => {
  const peaks = Float32Array.from([0, .5, -.25, .1, -1, .9, .2, .3]);
  assert.deepEqual(list(resamplePeaks(peaks, 2)), [-.25, .5, -1, .9]);
  assert.deepEqual(list(resamplePeaks(peaks, 8)), [0, .5, 0, .5, -.25, .1, -.25, .1, -1, .9, -1, .9, .2, .3, .2, .3]);
  assert.deepEqual(list(resamplePeaks(peaks, 3)), [0, .5, -.25, .1, -1, .9]);
  assert.deepEqual(list(mixToMono([Float32Array.from([1, 0, -1]), Float32Array.from([0, 0, 1])])), [.5, 0, 0]);
});

test('a pointer maps to a time inside the track, and keys step from the current time', () => {
  assert.equal(seekTime(50, 200, 120), 30);
  assert.equal(seekTime(-10, 200, 120), 0);
  assert.equal(seekTime(260, 200, 120), 120);
  assert.equal(seekTime(50, 0, 120), 0);
  assert.equal(seekTime(50, 200, NaN), 0);
  assert.equal(keySeekTime('ArrowRight', 10, 120), 15);
  assert.equal(keySeekTime('ArrowLeft', 3, 120), 0);
  assert.equal(keySeekTime('ArrowRight', 100, 120, true), 120);
  assert.equal(keySeekTime('PageUp', 10, 120), 22);
  assert.equal(keySeekTime('End', 10, 120), 120);
  assert.equal(keySeekTime('a', 10, 120), undefined);
});

test('the decode rate falls with the duration and a phone gets a smaller budget', () => {
  assert.deepEqual(analysisPlan(240, false), { sampleRate: 44100 });
  assert.deepEqual(analysisPlan(20 * 60, false), { sampleRate: 22050 });
  assert.deepEqual(analysisPlan(40 * 60, false), { sampleRate: 11025 });
  assert.match((analysisPlan(60 * 60, false) as { reason: string }).reason, /longer than 48 minutes/);
  assert.deepEqual(analysisPlan(240, true), { sampleRate: 22050 });
  assert.deepEqual(analysisPlan(10 * 60, true), { sampleRate: 11025 });
  assert.match((analysisPlan(15 * 60, true) as { reason: string }).reason, /longer than 12 minutes/);
});

test('the cache evicts the least recently used entries past its weight and always keeps the newest', () => {
  const cache = weightedCache<number[]>(5, value => value.length);
  cache.set('a', [1, 2]); cache.set('b', [1, 2]);
  assert.deepEqual(cache.get('a'), [1, 2]);
  cache.set('c', [1, 2]);
  assert.equal(cache.get('b'), undefined);
  assert.ok(cache.get('a') && cache.get('c'));
  cache.set('a', [1]); cache.set('d', [1, 2]);
  assert.equal(cache.size, 3);
  cache.set('huge', [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(cache.size, 1);
  assert.ok(cache.get('huge'));
  cache.delete('huge'); cache.set('e', [1, 2, 3, 4, 5]);
  assert.ok(cache.get('e'));
});

test('the analyzer keeps opposite stereo signals distinct but uses the mono mix for the spectrum', () => {
  const analyzer = createAnalyzer(4096);
  const left = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * Math.PI / 8));
  const right = left.map(sample => -sample);
  left[512] = .25; right[512] = -.25;
  const mono = analyzer.ingest('mono', [left], 8000, 1024);
  const stereo = analyzer.ingest('stereo', [left, right], 8000, 1024);
  assert.deepEqual(stereo.map(channel => list(channel.subarray(1024, 1026))), [[.25, .25], [-.25, -.25]]);
  assert.deepEqual(mono, stereo.slice(0, 1));
  const options = { fftSize: 128, columns: 8, rows: 16 };
  assert.ok(analyzer.spectrogram('mono', options)!.data.some(value => value > 0));
  assert.ok(analyzer.spectrogram('stereo', options)!.data.every(value => value === 0));
});
