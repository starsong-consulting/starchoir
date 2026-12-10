const formats: Record<string, { kind: 'audio' | 'video'; mime: string }> = {
  mp3: { kind: 'audio', mime: 'audio/mpeg' }, m4a: { kind: 'audio', mime: 'audio/mp4' },
  wav: { kind: 'audio', mime: 'audio/wav' }, ogg: { kind: 'audio', mime: 'audio/ogg' },
  opus: { kind: 'audio', mime: 'audio/ogg' }, flac: { kind: 'audio', mime: 'audio/flac' },
  aac: { kind: 'audio', mime: 'audio/aac' }, mp4: { kind: 'video', mime: 'video/mp4' },
  m4v: { kind: 'video', mime: 'video/mp4' }, webm: { kind: 'video', mime: 'video/webm' },
  ogv: { kind: 'video', mime: 'video/ogg' }, mov: { kind: 'video', mime: 'video/quicktime' },
};
export function playbackFormat(name: string) { const extension = name.toLowerCase().split('.').pop() ?? ''; return Object.hasOwn(formats, extension) ? formats[extension] : undefined; }
