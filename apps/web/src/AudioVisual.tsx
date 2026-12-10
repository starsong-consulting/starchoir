import React from 'react';
import { CommandButton, Segmented } from './CommandControls.tsx';
import { AnalysisUnavailable, loadPeaks, loadSpectrogram } from './audio-analysis.ts';
import { frequencyPosition, spectrogramPixels, type Spectrogram } from './audio-spectrum.ts';
import { formatTime, keySeekTime, resamplePeaks, seekTime } from './audio-math.ts';
import { readDataSaver } from './data-saver.ts';

/** How a comparison ties its takes together. */
export interface VisualLink {
  /** The player whose position this visual shows instead of its own, so every take marks the same moment. */
  lead?: HTMLMediaElement;
  /** Seconds the full width stands for, so takes of different lengths line up. */
  span?: number;
  seek?: (time: number) => void;
  duration?: (seconds: number) => void;
  /** The comparison shows one visual switch for all its takes. */
  sharedControls?: boolean;
}

export type VisualMode = 'wave' | 'spectrum' | 'both';
const MODE_KEY = 'starchoir-audio-visual'; const modeListeners = new Set<() => void>(); let chosenMode: VisualMode | undefined;
function visualMode(): VisualMode {
  if (chosenMode) return chosenMode;
  try { const stored = window.localStorage.getItem(MODE_KEY); return stored === 'spectrum' || stored === 'both' ? stored : 'wave'; } catch { return 'wave'; }
}
function setVisualMode(mode: VisualMode) {
  chosenMode = mode; try { window.localStorage.setItem(MODE_KEY, mode); } catch { /* The open tab still uses the selected visual. */ }
  for (const listener of modeListeners) listener();
}
const watchMode = (listener: () => void) => { modeListeners.add(listener); return () => { modeListeners.delete(listener); }; };
/** One choice for every audio visual on this device. The spectrogram is only computed once it is chosen. */
export function VisualModeToggle({ mini = false }: { mini?: boolean } = {}) {
  const mode = React.useSyncExternalStore(watchMode, visualMode);
  if (mini) return <select aria-label="Audio visual" value={mode} onChange={event => setVisualMode(event.target.value as VisualMode)}><option value="wave">Wave</option><option value="spectrum">Spectrum</option><option value="both">Both</option></select>;
  return <Segmented size="sm" label="Audio visual" value={mode} onChange={setVisualMode} options={[{ value: 'wave', label: 'Wave', title: 'Waveform' }, { value: 'spectrum', label: 'Spectrum', title: 'Spectrogram' }, { value: 'both', label: 'Both', title: 'Waveform and spectrogram' }]} />;
}

const isCompact = () => window.matchMedia?.('(max-width:700px), (pointer:coarse)').matches ?? false;
const savesData = () => { try { return readDataSaver(window.localStorage, !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData); } catch { return false; } };

function useDuration(media: HTMLMediaElement) {
  const [duration, setDuration] = React.useState(0);
  React.useEffect(() => {
    const read = () => setDuration(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0);
    read(); media.addEventListener('durationchange', read); media.addEventListener('loadedmetadata', read);
    return () => { media.removeEventListener('durationchange', read); media.removeEventListener('loadedmetadata', read); };
  }, [media]);
  return duration;
}

/** Redraws when the element resizes or the theme changes; `draw` gets the size in CSS pixels. */
function useCanvasSize(element: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = React.useState({ width: 0, height: 0, theme: 0 });
  React.useLayoutEffect(() => {
    const node = element.current; if (!node || typeof ResizeObserver !== 'function') return;
    const measure = () => setSize(current => current.width === node.clientWidth && current.height === node.clientHeight ? current : { ...current, width: node.clientWidth, height: node.clientHeight });
    measure(); const resize = new ResizeObserver(measure); resize.observe(node);
    const theme = new MutationObserver(() => setSize(current => ({ ...current, theme: current.theme + 1 }))); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { resize.disconnect(); theme.disconnect(); };
  }, [element]);
  return size;
}

function drawPeaks(canvas: HTMLCanvasElement, peaks: Float32Array[], width: number, height: number, scale: number) {
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d'); if (!context || !canvas.width || !canvas.height) return;
  context.fillStyle = getComputedStyle(canvas).color;
  const laneHeight = canvas.height / peaks.length, half = laneHeight / 2, thickness = Math.min(scale, laneHeight);
  peaks.forEach((channel, index) => {
    const columns = resamplePeaks(channel, canvas.width), center = index * laneHeight + half;
    for (let x = 0; x < canvas.width; x++) {
      const top = center - Math.min(1, columns[x * 2 + 1]) * half, bottom = center - Math.max(-1, columns[x * 2]) * half;
      const y = Math.min(top, (index + 1) * laneHeight - thickness);
      context.fillRect(x, y, 1, Math.max(thickness, bottom - y));
    }
  });
}

const frequencyLabels = [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']] as const;

/** A waveform and spectrogram of an audio player's file, with a playhead and seeking. They fill in after the player is usable. */
export function AudioVisual({ media, src, name, link }: { media: HTMLMediaElement; src: string; name: string; link?: VisualLink }) {
  const duration = useDuration(media); const compact = React.useMemo(isCompact, []);
  const [wanted, setWanted] = React.useState(() => !savesData());
  const [peaks, setPeaks] = React.useState<Float32Array[]>(); const [problem, setProblem] = React.useState<{ message: string; retry: boolean }>(); const [attempt, retry] = React.useReducer((count: number) => count + 1, 0);
  const [hover, setHover] = React.useState<{ at: number; time: number }>(); const dragging = React.useRef(false);
  const track = React.useRef<HTMLDivElement>(null); const wave = React.useRef<HTMLDivElement>(null); const base = React.useRef<HTMLCanvasElement>(null); const played = React.useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(wave);
  const mode = React.useSyncExternalStore(watchMode, visualMode); const showSpectrum = mode !== 'wave';
  const [spectrum, setSpectrum] = React.useState<Spectrogram>(); const [spectrumProblem, setSpectrumProblem] = React.useState(''); const spectrumCanvas = React.useRef<HTMLCanvasElement>(null);
  const report = link?.duration; React.useEffect(() => { if (duration) report?.(duration); }, [duration, report]);

  React.useEffect(() => {
    setPeaks(undefined); setProblem(undefined);
    if (!duration || !wanted) return;
    let current = true;
    loadPeaks(src, duration, compact).then(result => { if (current) setPeaks(result.peaks); }, error => { if (current) setProblem({ message: (error as Error).message || 'The waveform could not be loaded.', retry: !(error instanceof AnalysisUnavailable) }); });
    return () => { current = false; };
  }, [src, duration, compact, wanted, attempt]);

  React.useEffect(() => {
    if (!peaks || !size.width || !base.current || !played.current) return;
    const scale = Math.min(window.devicePixelRatio || 1, compact ? 2 : 3);
    drawPeaks(base.current, peaks, size.width, size.height, scale); drawPeaks(played.current, peaks, size.width, size.height, scale);
  }, [peaks, size, compact]);

  React.useEffect(() => {
    setSpectrum(undefined); setSpectrumProblem('');
    if (!peaks || !showSpectrum) return;
    let current = true;
    loadSpectrogram(src, duration, compact).then(result => { if (current) setSpectrum(result); }, error => { if (current) setSpectrumProblem((error as Error).message || 'The spectrogram could not be made.'); });
    return () => { current = false; };
  }, [src, duration, compact, peaks, showSpectrum]);
  React.useEffect(() => {
    const canvas = spectrumCanvas.current; if (!canvas || !spectrum) return;
    canvas.width = spectrum.columns; canvas.height = spectrum.rows;
    canvas.getContext('2d')?.putImageData(new ImageData(spectrogramPixels(spectrum), spectrum.columns, spectrum.rows), 0, 0);
  }, [spectrum]);

  const source = link?.lead ?? media;
  const place = React.useCallback((time: number, actual = time, sync = false) => {
    const node = track.current; if (!node || !duration) return;
    node.style.setProperty('--at', `${Math.min(duration, time) / duration * 100}%`);
    const value = String(Math.floor(Math.min(duration, actual)));
    if (sync || node.getAttribute('aria-valuenow') !== value) {
      node.setAttribute('aria-valuenow', value);
      node.setAttribute('aria-valuetext', `${formatTime(Number(value))} of ${formatTime(duration)}`);
    }
  }, [duration]);
  React.useEffect(() => {
    if (!peaks) return;
    const maxLead = 0.15;
    let frame: number | undefined, previousFrame: number | undefined;
    let sample = source.currentTime, position = sample, correction = 0;
    const sync = () => { sample = position = source.currentTime; correction = 0; place(position, position, true); };
    const tick = (now: number) => {
      const elapsed = previousFrame === undefined ? 0 : (now - previousFrame) / 1000;
      previousFrame = now;
      if (elapsed > maxLead) sync();
      else {
        // The media clock can repeat a sample across several frames. Advance at the playback rate
        // between samples and ease in corrections without moving backward during playback.
        const actual = source.currentTime, step = elapsed * source.playbackRate;
        if (sample !== actual) correction = actual - position - step;
        sample = actual;
        const adjust = correction * (1 - Math.exp(-elapsed / 0.15));
        correction -= adjust;
        const limit = Math.max(position, actual + maxLead * source.playbackRate);
        position = Math.min(limit, position + Math.max(0, step + adjust));
        place(position, actual);
      }
      frame = window.requestAnimationFrame(tick);
    };
    const stop = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = previousFrame = undefined; sync();
    };
    const start = () => { stop(); if (!source.paused && !source.ended && !source.seeking && source.readyState >= 3) frame = window.requestAnimationFrame(tick); };
    const update = () => { if (frame === undefined) sync(); };
    const events = { playing: start, seeked: start, pause: stop, waiting: stop, seeking: stop, ended: stop, emptied: stop, timeupdate: update };
    for (const [event, listener] of Object.entries(events)) source.addEventListener(event, listener);
    start();
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      for (const [event, listener] of Object.entries(events)) source.removeEventListener(event, listener);
    };
  }, [source, place, peaks]);

  function seek(time: number) { if (link?.seek) link.seek(time); else media.currentTime = time; place(source.currentTime); }
  function pointed(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect(); const time = seekTime(event.clientX - box.left, box.width, duration);
    setHover({ at: time / duration, time }); return time;
  }
  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button) return;
    // The preview window reads a touch drag on its body as a swipe to the next file.
    event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId); dragging.current = true; seek(pointed(event));
  }
  function pointerMove(event: React.PointerEvent<HTMLDivElement>) { const time = pointed(event); if (dragging.current) seek(time); }
  function pointerEnd(event: React.PointerEvent<HTMLDivElement>) { dragging.current = false; if (event.type !== 'pointerup' || event.pointerType !== 'mouse') setHover(undefined); }
  function keyDown(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); if (media.paused) void media.play()?.catch(() => {}); else media.pause(); return; }
    const time = keySeekTime(event.key, Math.min(duration, source.currentTime || 0), duration, event.shiftKey); if (time === undefined) return;
    event.preventDefault(); event.stopPropagation(); seek(time);
  }

  if (!wanted) return <div className="audio-visual"><div className="audio-visual-bar"><CommandButton size="sm" variant="ghost" onClick={() => setWanted(true)}>Show waveform</CommandButton></div></div>;
  if (problem) return <div className="audio-visual"><div className="audio-visual-bar"><span role="status">{problem.message}</span>{problem.retry && <CommandButton size="sm" variant="ghost" onClick={retry}>Try again</CommandButton>}</div></div>;
  const width = link?.span && duration ? `${Math.min(1, duration / link.span) * 100}%` : undefined;
  const stereo = peaks?.length === 2;
  return <div className="audio-visual" data-ready={peaks ? true : undefined}>
    <div ref={track} className="audio-visual-track" style={{ width }} role="slider" tabIndex={peaks ? 0 : -1} aria-label={`Seek in ${name}`} aria-description={stereo && mode !== 'spectrum' ? 'Stereo waveform: left channel above right channel' : undefined} aria-valuemin={0} aria-valuemax={Math.floor(duration)} aria-disabled={!peaks || undefined}
      onPointerDown={peaks && pointerDown} onPointerMove={peaks && pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onPointerLeave={event => { if (!dragging.current) pointerEnd(event); }} onKeyDown={peaks && keyDown}>
      <div ref={wave} className="audio-wave" data-stereo={stereo || undefined} hidden={mode === 'spectrum'}><canvas ref={base} /><div className="audio-wave-played"><canvas ref={played} /></div>
        {stereo && <div className="audio-channel-labels" aria-hidden="true"><span>L</span><span>R</span></div>}
      </div>
      {showSpectrum && <div className="audio-spectrum">
        <canvas ref={spectrumCanvas} />
        {spectrum ? frequencyLabels.filter(([hz]) => hz > spectrum.minHz && hz < spectrum.maxHz).map(([hz, label]) => <span key={hz} className="audio-frequency" style={{ bottom: `${frequencyPosition(hz, spectrum.minHz, spectrum.maxHz) * 100}%` }}>{label}</span>)
          : <span className="audio-visual-status" role="status">{spectrumProblem || 'Analyzing spectrogram...'}</span>}
      </div>}
      {peaks && <div className="audio-playhead" />}
      {peaks && hover && <div className="audio-hover" style={{ left: `${hover.at * 100}%` }}><span data-side={hover.at > .5 ? 'left' : undefined}>{formatTime(hover.time)}</span></div>}
      {!peaks && mode !== 'spectrum' && <span className="audio-visual-status" role="status">{duration ? 'Loading waveform...' : ''}</span>}
    </div>
    {!link?.sharedControls && <div className="audio-visual-bar"><VisualModeToggle /></div>}
  </div>;
}
