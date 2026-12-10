import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';
import { createAnalyzer } from '../apps/web/src/audio-math.ts';
import type { SpectrogramOptions } from '../apps/web/src/audio-spectrum.ts';

// jsdom has no audio decoding, workers or canvas: the file fetch, the decoder and the worker are stubbed at their boundary.
async function setup() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://coordinator.example', pretendToBeVisual: true });
  dom.window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  const names = ['window', 'document', 'HTMLElement', 'fetch', 'OfflineAudioContext', 'Worker'] as const;
  const original = Object.fromEntries(names.map(name => [name, (globalThis as Record<string, unknown>)[name]]));
  const fetched: string[] = []; const analyzer = createAnalyzer(1_000_000);
  class Decoder { async decodeAudioData(bytes: ArrayBuffer) { return { numberOfChannels: new Uint8Array(bytes)[0], getChannelData: (channel: number) => Float32Array.from([channel, .5, -.5, 0]) }; } }
  class InlineWorker {
    onmessage?: (event: { data: unknown }) => void;
    postMessage(request: { id: number; key: string } & ({ kind: 'peaks'; channels: Float32Array[]; sampleRate: number; columns: number } | { kind: 'spectrogram'; options: SpectrogramOptions })) {
      queueMicrotask(() => this.onmessage?.({ data: request.kind === 'peaks' ? { id: request.id, peaks: analyzer.ingest(request.key, request.channels, request.sampleRate, request.columns) } : { id: request.id, spectrogram: analyzer.spectrogram(request.key, request.options) } }));
    }
    terminate() {}
  }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, OfflineAudioContext: Decoder, Worker: InlineWorker,
    fetch: async (url: string) => { fetched.push(url); return new Response(new Uint8Array([url.includes('mono.mp3') ? 1 : 2])); } });
  const React = await import('react'); const testing = await import('@testing-library/react'); const { AudioVisual } = await import('../apps/web/src/AudioVisual.tsx');
  const player = (duration: number, time = 0) => { const media = dom.window.document.createElement('audio'); Object.defineProperties(media, { duration: { value: duration }, currentTime: { value: time, writable: true } }); return media; };
  const ready = async (root: ParentNode) => testing.waitFor(() => { const slider = root.querySelector<HTMLElement>('.audio-visual[data-ready] [role=slider]'); assert.ok(slider); return slider; });
  const sized = (slider: HTMLElement) => { slider.getBoundingClientRect = () => ({ left: 10, width: 200, top: 0, height: 50, right: 210, bottom: 50, x: 10, y: 0, toJSON() {} }); return slider; };
  return { React, testing, AudioVisual, fetched, player, ready, sized, restore: () => { testing.cleanup(); Object.assign(globalThis, original); } };
}

test('a waveform seeks its player by pointer and keys, and a file is analyzed once per version', async () => {
  const { React, testing: { render, fireEvent }, AudioVisual, fetched, player, ready, sized, restore } = await setup();
  try {
    const media = player(100); let swipes = 0;
    const ui = render(React.createElement('div', { onPointerDown: () => { swipes++; } }, React.createElement(AudioVisual, { media, src: '/api/playback?path=take.mp3&revision=1', name: 'take.mp3' })));
    const slider = sized(await ready(ui.container));
    assert.equal(slider.getAttribute('aria-label'), 'Seek in take.mp3');
    assert.match(slider.getAttribute('aria-description')!, /left channel above right/);
    assert.deepEqual([...slider.querySelectorAll('.audio-channel-labels > span')].map(label => label.textContent), ['L', 'R']);
    fireEvent.pointerDown(slider, { clientX: 60, button: 0 });
    assert.equal(media.currentTime, 25);
    assert.equal(slider.getAttribute('aria-valuetext'), '0:25 of 1:40');
    assert.equal(slider.style.getPropertyValue('--at'), '25%');
    assert.equal(ui.container.querySelector('.audio-hover')?.textContent, '0:25');
    // A drag keeps seeking; the preview window never sees it as a swipe.
    fireEvent.pointerMove(slider, { clientX: 110 }); assert.equal(media.currentTime, 50);
    fireEvent.pointerUp(slider, { clientX: 110 }); fireEvent.pointerMove(slider, { clientX: 20 }); assert.equal(media.currentTime, 50);
    assert.equal(swipes, 0);
    fireEvent.keyDown(slider, { key: 'ArrowRight' }); assert.equal(media.currentTime, 55);
    fireEvent.keyDown(slider, { key: 'Home' }); assert.equal(media.currentTime, 0);

    const again = render(React.createElement(AudioVisual, { media: player(100), src: '/api/playback?path=take.mp3&revision=1', name: 'take.mp3' }));
    await ready(again.container);
    assert.deepEqual(fetched, ['/api/playback?path=take.mp3&revision=1']);
    const changed = render(React.createElement(AudioVisual, { media: player(100), src: '/api/playback?path=take.mp3&revision=2', name: 'take.mp3' }));
    await ready(changed.container);
    assert.equal(fetched.length, 2);
    const mono = render(React.createElement(AudioVisual, { media: player(100), src: '/api/playback?path=mono.mp3', name: 'mono.mp3' }));
    const monoSlider = await ready(mono.container);
    assert.equal(monoSlider.hasAttribute('aria-description'), false);
    assert.equal(monoSlider.querySelector('.audio-channel-labels'), null);
  } finally { restore(); }
});

test('the playhead advances between media-clock samples and snaps on seek or buffering', async () => {
  const { React, testing: { render, fireEvent }, AudioVisual, player, ready, restore } = await setup();
  try {
    const media = player(100, 25); media.playbackRate = 2;
    let paused = true; Object.defineProperties(media, { paused: { get: () => paused }, readyState: { value: 4 } });
    const frames = new Map<number, FrameRequestCallback>(); let id = 0;
    window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
    window.cancelAnimationFrame = key => { frames.delete(key); };
    const advance = (now: number) => { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(now); };
    const ui = render(React.createElement(AudioVisual, { media, src: '/api/playback?path=clock.mp3&revision=1', name: 'clock.mp3' }));
    const slider = await ready(ui.container);
    const position = () => parseFloat(slider.style.getPropertyValue('--at'));
    paused = false; fireEvent.playing(media);
    advance(0); assert.equal(position(), 25);
    advance(20); assert.ok(Math.abs(position() - 25.04) < 1e-6);
    advance(40); assert.ok(Math.abs(position() - 25.08) < 1e-6);
    media.currentTime = 25.1; fireEvent.timeUpdate(media); assert.ok(Math.abs(position() - 25.08) < 1e-6);
    advance(60); assert.ok(position() > 25.08 && position() < 25.14);
    fireEvent.waiting(media); advance(80); assert.equal(frames.size, 0); assert.equal(position(), 25.1);
    media.currentTime = 75; fireEvent.seeking(media); assert.equal(position(), 75);
    fireEvent.seeked(media); advance(100); advance(120); assert.ok(position() > 75);
    paused = true; fireEvent.pause(media); assert.equal(position(), 75); assert.equal(frames.size, 0);
  } finally { restore(); }
});

test('a linked waveform follows the leading take on a shared time scale, and a long file says why it has no waveform', async () => {
  const { React, testing: { render, fireEvent, waitFor }, AudioVisual, fetched, player, ready, sized, restore } = await setup();
  try {
    const media = player(100), lead = player(200, 50); const seeks: number[] = [];
    const ui = render(React.createElement(AudioVisual, { media, src: '/api/playback?path=short.mp3&revision=1', name: 'short.mp3', link: { lead, span: 200, seek: (time: number) => seeks.push(time) } }));
    const slider = sized(await ready(ui.container));
    assert.equal(slider.style.width, '50%');
    assert.equal(slider.style.getPropertyValue('--at'), '50%');
    fireEvent.pointerDown(slider, { clientX: 110, button: 0 });
    assert.deepEqual(seeks, [50]); assert.equal(media.currentTime, 0);

    const before = fetched.length;
    const long = render(React.createElement(AudioVisual, { media: player(3600), src: '/api/playback?path=long.mp3&revision=1', name: 'long.mp3' }));
    await waitFor(() => assert.match(long.container.textContent ?? '', /longer than 48 minutes/));
    assert.equal(long.container.querySelector('[role=slider]'), null);
    assert.equal(fetched.length, before);
  } finally { restore(); }
});

test('the spectrogram is made on demand from the decoded file, and the choice applies to every visual', async () => {
  const { React, testing: { render, fireEvent, waitFor, act }, AudioVisual, fetched, player, ready, restore } = await setup();
  try {
    const one = render(React.createElement(AudioVisual, { media: player(100), src: '/api/playback?path=a.mp3&revision=1', name: 'a.mp3' }));
    const two = render(React.createElement(AudioVisual, { media: player(100), src: '/api/playback?path=b.mp3&revision=1', name: 'b.mp3', link: { sharedControls: true } }));
    await ready(one.container); await ready(two.container);
    assert.equal(one.container.querySelector('.audio-spectrum'), null);
    assert.equal(two.container.querySelector('[role=radiogroup]'), null);
    fireEvent.click(one.getByRole('radio', { name: 'Spectrum' }));
    for (const ui of [one, two]) await waitFor(() => assert.deepEqual([...ui.container.querySelectorAll('.audio-frequency')].map(label => label.textContent), ['100 Hz', '1 kHz', '10 kHz']));
    assert.equal(one.container.querySelector<HTMLElement>('.audio-wave')!.hidden, true);
    assert.equal(fetched.length, 2);
    fireEvent.click(one.getByRole('radio', { name: 'Both' }));
    assert.equal(two.container.querySelector<HTMLElement>('.audio-wave')!.hidden, false);
    assert.ok(two.container.querySelector('.audio-spectrum'));
  } finally { await act(async () => { fireEvent.click(document.querySelector('[role=radio]')!); }); restore(); }
});
