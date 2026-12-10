import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { SessionFiles } from './files.ts';

export const FILE_PRESENTATION_SECTION = 'starchoir_file_previews';
export const LINKED_FILE_GUIDANCE = [
  'When mentioning any file or artifact the user may open, preview, or download in Starchoir, use a Markdown link with its actual absolute path on this Pi host: [report.md](</absolute/path/report.md>). Bare paths and backticked paths are copyable text, not preview links, and do not appear in Shared Files.',
  'Built-in previews for linked files: images (PNG/JPG/WebP/GIF/SVG, inline thumbnails + zoom), Markdown & HTML (source/preview/split + interactive HTML tab), CSV/TSV tables, collapsible JSON/JSONL/NDJSON, YAML and TOML, PDF (search/pagination), 3D/CAD/EDA (STL, 3MF, STEP, .blend, KiCad .kicad_pcb/.kicad_sch), audio/video (MP4/WebM/MP3/WAV/OGG/FLAC), and text/code.',
  'To compare audio or video takes, or show media beside lyrics or notes, write and link a layout file named *.starchoir-preview.json; paths are relative to it: {"starchoirPreview":1,"title":"Takes","root":{"type":"row","children":[{"type":"compare","playback":"sync","items":[{"path":"take-1.mp3"},{"path":"take-2.mp3"}]},{"type":"file","path":"lyrics.md"}]}}. Frame types: row/column (children, optional sizes as relative weights), file (any previewable file), compare (audio, video or image items; playback solo, sync, together or free; for two images view "swipe" or "onion" overlays them), list (items, target file-frame id), folder, note (text). A top-level "maximized" frame id opens that frame filling the window. A file frame or comparison item may carry "caption" (Markdown shown under it). A top-level "choices" object ({"options":["Keep","Change","Drop"],"prompt":"optional first line"}) puts those buttons under every file and comparison item; the picks come back to you as one message, so use it to let the user judge several pieces of media. Layouts too large for the window scroll instead of shrinking frames.',
  'To show an image inside your reply, use Markdown image syntax with its absolute path: ![What it shows](</absolute/path/chart.png>). It renders as the picture itself, and tapping it opens the zoomable preview; a plain link shows a small thumbnail instead. Remote image URLs are shown as links and never loaded automatically.',
  'To share a folder, call export_folder and link its absolute path with a trailing slash: [Results](</absolute/path/results/>) (opens a thumbnailed folder browser without putting contents in your context).',
].join('\n');
export const FILE_PRESENTATION_GUIDANCE = [LINKED_FILE_GUIDANCE,
  'Use plot_graph for interactive charts instead of ASCII tables or static images. Use angle brackets around link destinations to handle spaces and parentheses. Links do not grant file access; preserve existing permissions and approval flows.',
].join('\n');
const block = `\n\n<${FILE_PRESENTATION_SECTION}>\n${FILE_PRESENTATION_GUIDANCE}\n</${FILE_PRESENTATION_SECTION}>`;
function patch(prompt: string, enabled: boolean) { const base = prompt.replaceAll(block, ''); return enabled ? base + block : base; }

export function filePresentation(pi: Pick<ExtensionAPI, 'on'>, currentFiles: () => Pick<SessionFiles, 'localId'> | undefined) {
  pi.on('before_agent_start', (event, ctx) => {
    const scope = currentFiles(); const enabled = !!scope && ctx.mode === 'tui' && scope.localId === ctx.sessionManager.getSessionId();
    if (event.systemPromptOptions?.sections) {
      if (enabled) event.systemPromptOptions.sections[FILE_PRESENTATION_SECTION] = FILE_PRESENTATION_GUIDANCE;
      else delete event.systemPromptOptions.sections[FILE_PRESENTATION_SECTION];
      if (typeof event.systemPromptOptions.forceSystemPrompt === 'string') event.systemPromptOptions.forceSystemPrompt = patch(event.systemPromptOptions.forceSystemPrompt, enabled);
      return;
    }
    const systemPrompt = patch(event.systemPrompt, enabled);
    if (systemPrompt !== event.systemPrompt) return { systemPrompt };
  });
}
