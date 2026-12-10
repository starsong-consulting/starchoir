import React from 'react';
import { MediaMiniContext, PreviewTools, usePreviewInfo } from './FilePreviewDialog.tsx';
import { formatDuration, joinInfo } from './preview-info.ts';
import { CommandButton, IconButton } from './CommandControls.tsx';
import { AudioVisual, VisualModeToggle, type VisualLink } from './AudioVisual.tsx';
import { useMiniMove } from './media-mini-bounds.ts';
import type { playbackFormat } from '../../../packages/protocol/src/playback.ts';

type Format = NonNullable<ReturnType<typeof playbackFormat>>;
export type MediaEvents = Pick<React.ComponentProps<'audio'>, 'onPlay' | 'onPause' | 'onSeeked'>;

function MiniControls({ media, name, restore, close }: { media: HTMLMediaElement; name: string } & NonNullable<React.ContextType<typeof MediaMiniContext>>) {
  const move = useMiniMove();
  const [{ playing, duration, time }, setPlayback] = React.useState({ playing: false, duration: 0, time: 0 });
  React.useEffect(() => {
    const update = () => setPlayback({ playing: !media.paused && !media.ended, duration: Number.isFinite(media.duration) ? media.duration : 0, time: media.currentTime });
    const events = ['play', 'pause', 'ended', 'emptied', 'timeupdate', 'durationchange'];
    update();
    for (const event of events) media.addEventListener(event, update);
    return () => { for (const event of events) media.removeEventListener(event, update); };
  }, [media]);
  function seek(seconds: number) {
    if (!duration) return;
    media.currentTime = Math.max(0, Math.min(duration, seconds));
    setPlayback(previous => ({ ...previous, time: media.currentTime }));
  }
  return <div className="media-mini-controls command-bar" role="group" aria-label="Miniplayer controls">
    <IconButton {...move} data-mini-move icon="drag" size="sm" label="Move miniplayer" title="Drag within the session log, or use the arrow keys" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" />
    <IconButton icon="rewind-media" size="sm" label="Back 10 seconds" disabled={!duration} onClick={() => seek(media.currentTime - 10)} />
    <IconButton icon={playing ? 'pause-media' : 'play-media'} size="sm" label={playing ? 'Pause' : 'Play'} onClick={() => { if (media.paused || media.ended) void media.play().catch(() => {}); else media.pause(); }} />
    <IconButton icon="forward-media" size="sm" label="Forward 10 seconds" disabled={!duration} onClick={() => seek(media.currentTime + 10)} />
    <input type="range" aria-label="Playback position" title={name} min={0} max={duration} step="any" value={time} disabled={!duration} onChange={event => seek(event.currentTarget.valueAsNumber)} />
    {media.tagName === 'AUDIO' && <VisualModeToggle mini />}
    <IconButton data-mini-restore icon="restore-player" size="sm" label="Restore full preview" onClick={restore} />
    <IconButton icon="close" size="sm" label="Close miniplayer" onClick={close} />
  </div>;
}
export function MediaPlayer({ src, format, name, element, events, link, details }: { src: string; format: Format; name: string; /** Format and size, shown with the resolution and duration once the media has loaded. */ details?: string; element?: (media: HTMLMediaElement | null) => void; events?: MediaEvents; link?: VisualLink }) {
  const mini = React.useContext(MediaMiniContext);
  const audio = format.kind === 'audio';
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
  const props = { ...events, ref: attach, controls: !mini, preload: 'metadata' as const, 'aria-label': `Play ${name}`, onError: failed };
  const source = <source src={src} type={format.mime} />;
  return <div className={`media-preview${audio ? ' audio' : ''}`}>
    {audio && media && <AudioVisual media={media} src={src} name={name} link={mini ? { ...link, sharedControls: true } : link} />}
    {audio ? <audio key={generation} {...props} hidden={!!mini}>{source}</audio> : <video key={generation} {...props} playsInline>{source}</video>}
    {error && <><p role="status">{error}</p>{!mini && <PreviewTools><CommandButton size="sm" onClick={() => { attempt.current = 0; retry(); }}>Try again</CommandButton></PreviewTools>}</>}
    {mini && media && <MiniControls media={media} name={name} {...mini} />}
  </div>;
}
