import React from 'react';
import { MediaMiniContext, PreviewTools, usePreviewInfo } from './FilePreviewDialog.tsx';
import { formatDuration, joinInfo } from './preview-info.ts';
import { CommandButton, IconButton } from './CommandControls.tsx';
import { AudioVisual, VisualModeToggle, type VisualLink } from './AudioVisual.tsx';
import { useMiniMove } from './media-mini-bounds.ts';
import type { playbackFormat } from '../../../packages/protocol/src/playback.ts';

type Format = NonNullable<ReturnType<typeof playbackFormat>>;
export type MediaEvents = Pick<React.ComponentProps<'audio'>, 'onPlay' | 'onPause' | 'onSeeked'>;

function togglePlayback(media: HTMLMediaElement) {
  if (media.paused || media.ended) void media.play().catch(() => {});
  else media.pause();
}
function PlaybackControls({ media, name, loop, toggleLoop }: { media: HTMLMediaElement; name: string; loop: boolean; toggleLoop: () => void }) {
  const mini = React.useContext(MediaMiniContext);
  const video = media.tagName === 'VIDEO';
  const [fullscreen, setFullscreen] = React.useState(false);
  React.useEffect(() => {
    if (!video) return;
    const doc = media.ownerDocument;
    const update = () => setFullscreen(doc.fullscreenElement === media.parentElement);
    update(); doc.addEventListener('fullscreenchange', update);
    return () => doc.removeEventListener('fullscreenchange', update);
  }, [media, video]);
  const move = useMiniMove();
  const [{ playing, duration, time, volume, muted, rate }, setPlayback] = React.useState({ playing: false, duration: 0, time: 0, volume: 1, muted: false, rate: 1 });
  React.useEffect(() => {
    const update = () => setPlayback({ playing: !media.paused && !media.ended, duration: Number.isFinite(media.duration) ? media.duration : 0, time: media.currentTime, volume: media.volume, muted: media.muted, rate: media.playbackRate });
    const events = ['play', 'pause', 'ended', 'emptied', 'timeupdate', 'durationchange', 'volumechange', 'ratechange'];
    update();
    for (const event of events) media.addEventListener(event, update);
    return () => { for (const event of events) media.removeEventListener(event, update); };
  }, [media]);
  function seek(seconds: number) {
    if (!duration) return;
    media.currentTime = Math.max(0, Math.min(duration, seconds));
    setPlayback(previous => ({ ...previous, time: media.currentTime }));
  }
  const clock = `${formatDuration(time) ?? '0:00'} / ${duration ? formatDuration(duration) : '--:--'}`;
  return <div className={mini ? 'media-mini-controls command-bar' : 'media-controls command-bar'} role="group" aria-label={mini ? 'Miniplayer controls' : `Playback controls for ${name}`}>
    {mini && <IconButton {...move} data-mini-move icon="drag" size="sm" label="Move miniplayer" title="Drag within the session log, or use the arrow keys" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" />}
    <IconButton icon="rewind-media" size="sm" label="Back 10 seconds" disabled={!duration} onClick={() => seek(media.currentTime - 10)} />
    <IconButton icon={playing ? 'pause-media' : 'play-media'} size="sm" label={playing ? 'Pause' : 'Play'} onClick={() => togglePlayback(media)} />
    <IconButton icon="forward-media" size="sm" label="Forward 10 seconds" disabled={!duration} onClick={() => seek(media.currentTime + 10)} />
    <IconButton icon="loop-media" size="sm" label="Loop" pressed={loop} onClick={toggleLoop} />
    <input className="media-seek" type="range" aria-label="Playback position" aria-valuetext={clock} title={clock} min={0} max={duration} step="any" value={time} disabled={!duration} onChange={event => seek(event.currentTarget.valueAsNumber)} />
    {mini ? <>
      {!video && <VisualModeToggle mini />}
      <IconButton data-mini-restore icon="restore-player" size="sm" label="Restore full preview" onClick={mini.restore} />
      <IconButton icon="close" size="sm" label="Close miniplayer" onClick={mini.close} />
    </> : <>
      <span className="media-clock">{clock}</span>
      <IconButton icon={muted || !volume ? 'muted' : 'sound'} size="sm" label={muted || !volume ? 'Unmute' : 'Mute'} onClick={() => {
        if (!media.volume) { media.volume = 1; media.muted = false; } else media.muted = !media.muted;
      }} />
      <input className="media-volume" type="range" aria-label="Volume" min={0} max={1} step={0.01} value={muted ? 0 : volume} onChange={event => { media.volume = event.currentTarget.valueAsNumber; media.muted = false; }} />
      <select aria-label="Playback speed" title="Playback speed" value={rate} onChange={event => { media.playbackRate = Number(event.currentTarget.value); }}>
        {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
      </select>
      {video && media.ownerDocument.fullscreenEnabled && <IconButton size="sm" icon={fullscreen ? 'restore' : 'expand'} label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => {
        const change = fullscreen ? media.ownerDocument.exitFullscreen() : media.parentElement?.requestFullscreen();
        void change?.catch(() => {});
      }} />}
    </>}
  </div>;
}
export function MediaPlayer({ src, format, name, element, events, link, details }: { src: string; format: Format; name: string; /** Format and size, shown with the resolution and duration once the media has loaded. */ details?: string; element?: (media: HTMLMediaElement | null) => void; events?: MediaEvents; link?: VisualLink }) {
  const mini = React.useContext(MediaMiniContext);
  const audio = format.kind === 'audio';
  const [loop, setLoop] = React.useState(false);
  const [error, setError] = React.useState(''); const [generation, setGeneration] = React.useState(0);
  const attempt = React.useRef(0); const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // One callback for the element's life: the visual and a comparison hold on to the element it reports.
  const [media, setMedia] = React.useState<HTMLMediaElement | null>(null); const report = React.useRef(element); report.current = element;
  const attach = React.useCallback((node: HTMLMediaElement | null) => { setMedia(node); report.current?.(node); }, []);
  React.useEffect(() => { attempt.current = 0; setError(''); return () => clearTimeout(timer.current); }, [src]);
  const [facts, setFacts] = React.useState('');
  React.useEffect(() => {
    if (!media) return;
    const read = () => setFacts(joinInfo(media.tagName === 'VIDEO' && (media as HTMLVideoElement).videoWidth ? `${(media as HTMLVideoElement).videoWidth} \u00d7 ${(media as HTMLVideoElement).videoHeight}` : undefined, formatDuration(media.duration)));
    read(); media.addEventListener('loadedmetadata', read); media.addEventListener('durationchange', read);
    return () => { media.removeEventListener('loadedmetadata', read); media.removeEventListener('durationchange', read); };
  }, [media, generation]);
  usePreviewInfo(mini ? undefined : joinInfo(details, facts));
  function retry() { clearTimeout(timer.current); setError(''); setGeneration(value => value + 1); }
  function failed(event: React.SyntheticEvent<HTMLMediaElement>) {
    clearTimeout(timer.current);
    const transient = event.currentTarget.error?.code === 2; const next = attempt.current;
    if (transient && next < 3) { const delay = 2 ** next; attempt.current++; setError(`Media connection failed. Retrying in ${delay} ${delay === 1 ? 'second' : 'seconds'} (${next + 1}/3).`); timer.current = setTimeout(retry, delay * 1000); }
    else setError('This media could not be played. Download it to open it in another app.');
  }
  const props = { ...events, ref: attach, loop, preload: 'metadata' as const, 'aria-label': `Play ${name}`, onError: failed };
  const source = <source src={src} type={format.mime} />;
  return <div className={`media-preview${audio ? ' audio' : ''}`}>
    {audio && media && <AudioVisual media={media} src={src} name={name} link={mini ? { ...link, sharedControls: true } : link} />}
    {audio ? <audio key={generation} {...props} hidden>{source}</audio> : <video key={generation} {...props} playsInline onClick={event => togglePlayback(event.currentTarget)}>{source}</video>}
    {error && <><p role="status">{error}</p>{!mini && <PreviewTools><CommandButton size="sm" onClick={() => { attempt.current = 0; retry(); }}>Try again</CommandButton></PreviewTools>}</>}
    {media && <PlaybackControls media={media} name={name} loop={loop} toggleLoop={() => setLoop(value => !value)} />}
  </div>;
}
