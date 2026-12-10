# Files and secrets

Uploading files to a session host, previewing and downloading files, exporting
folders, and handing secrets to an agent without putting them in the transcript.
The security properties are summarized in [threat-model.md](threat-model.md).

## Files

The **paperclip** explains unavailable sharing or connection state when clicked,
with an explicit guarded **Reload idle Pi** action where supported. The picker
opens only when the session advertises file sharing; errors stay visible outside
the clipped composer. Reload is never automatic and requires idle Pi.

Use the **paperclip** button (Attach file) to upload a file of any size (older agents accept up to 20 MiB) to a private, conversation-specific
folder on the selected session host. Short numbered markers such as `[Image 1]`
appear at the current selection as soon as files are queued. Matching numbered
cards show filenames, previews and progress. Finishing an upload never edits the
text or moves its cursor. Send queues the message while its attachments finish,
and expands their markers to file links before delivery. Uploads continue when you
switch sessions. If an upload fails or the page reloads, the message is held and
marked as needing attention; recall it, choose the original file to resume, then
send the message again. Uploads can be paused and retried. The original file's SHA-256 must match the saved checkpoint. Upgraded agents safely recognize repeated
chunks and retain partial uploads across extension reloads for ten minutes.
Click a local thumbnail or tool image to enlarge it. Attachment cards open
preview panes with Download and Close icons; Escape closes the focused preview without
triggering Abort. Removing a marker detaches the file and cancels incomplete transfers.
Transfers require a connected Pi extension or upload-capable Antigravity bridge
with content sharing enabled. Existing Pi terminals need `/reload` after installation.
For Antigravity, upload support takes effect when the owning machine starts the
updated native bridge. The prompt contains only the message and local file links.

Local Markdown links such as `[Report](reports/result.pdf)` or an absolute workspace
path open file previews and downloads. Windows drive links such as
`file:///C:/exports/report.pdf` resolve on the Pi host; WSL uses `wslpath` to find
the configured drive mount. Raster images up to 4 MiB and the first
64 KiB of text can be previewed. CSV and TSV open as keyboard-navigable tables with
pinned headers and paged rows. JSON, JSONL, NDJSON, YAML and TOML open as collapsible, highlighted sections.
JSON syntax errors point to their line and column in the source. Switch to Source
or Both to inspect the original text. Download always keeps the complete file.
PDF links stream pages from files of any size
with a current agent, or up to 20 MiB with an older agent. SVG, STL, 3MF, STEP, Blender and
KiCad board and schematic previews are available for files up to 16 MiB, including
local attachment cards. Audio and video files can be played with native controls where the browser
supports their codecs; remote playback streams from the Pi session. Use **Open miniplayer**
in a media preview to put playback controls in one line at the top right of the session log.
Video shows a small live thumbnail. **Restore full preview** keeps playback at the same position. PDF previews support continuous scrolling, selectable
text, page navigation, zoom and text
search. External PDF links open separately; embedded scripts are disabled. 3D
models can be rotated and zoomed. Blender
previews support uncompressed, gzip and single-frame Zstandard files and mesh geometry; modifiers, packed textures
and other Blender features are not evaluated. KiCad previews use the bundled KiCanvas
viewer and support KiCad 6 and later. Archives and unsupported formats are
download-only. HTML files up to 1 MiB can be previewed as static pages with inline styles in an isolated sandbox; scripts, navigation, forms and remote resources are disabled. The footer offers **Show source** and **Open interactive**. Shared HTML opens in a separate, opaque-origin tab at an authenticated document URL. Relative links can navigate to sibling HTML pages. Linked stylesheets, raster images and fonts are read under the same session file permissions as the document. Inline scripts can run, but cannot access dashboard credentials or APIs. Interactive copies of local attachments do not have companion files and expire after two minutes. Previewing a local attachment asks before sending a temporary copy to the coordinator. External images in messages remain links.
Tool image previews also offer **Download image**.

To share a folder, call `export_folder` and link its absolute path with a trailing slash, for example `[Results](</path/to/results/>)`. The dashboard browses the exported folder and subfolders without sending their contents to the model. It previews PNG, JPEG, GIF and WebP images and offers downloads for other files. Hidden files are listed; links are followed when their target stays inside an approved folder. Starchoir's private state remains unavailable. Same-host image previews stream directly from the authorized file; remote sessions relay the bytes without involving the model. Remote folder browsing requires an updated Pi extension.

Downloads are restricted to files in the session workspace, its own
upload folder, or folders explicitly exported by that conversation. Pi can call
`export_folder` with `{"path":"/absolute/path/to/exports"}` to share an output
folder. Use `{"action":"list"}` to inspect grants, or
`{"action":"remove","path":"/absolute/path/to/exports"}` to revoke one.
Paths are resolved on the Pi host, relative to its working directory when needed.

Any number of folders can be exported per conversation. Grants survive reconnects and reloads of that conversation, but are not
inherited by forks or new conversations. They are stored in a mode-0600
`file-exports-<conversation-hash>.json` under the agent state directory and checked
on every read, so revocation also blocks ongoing downloads. Invalid or insecure
configuration grants no export access. A linked folder is stored as its resolved
target. Only the agent state directory cannot be exported.

Every path is resolved before access and must stay inside the workspace, the upload
folder or an approved folder. Private agent state and other conversations' uploads
are denied. Uploads are mode 0600 inside mode 0700 folders. Partials expire after ten minutes.
Completed uploads age out after 24 hours, except for links retained by Pi's current
conversation branch. Save a copy elsewhere if you need it longer. Remote transfers relay bounded chunks without storing payloads
on the coordinator. Verified same-host Pi uploads use private temporary 4 MiB staging files,
which are removed after each batch. Remote file previews are loaded only after a click; files selected
on this device can also show a local thumbnail or text excerpt.

## Private secrets

The agent can call **request_secret** when it needs a token or password. A masked
input appears in the dashboard only while that request is pending, like a question.
**Provide secret** writes its exact value (no added newline) to a 0600 file in a
private 0700 directory on the selected Pi host, outside workspace and upload
folders. The tool receives only the path and handling instructions, never the
value. **Decline** cancels the request; aborting the tool also clears the dialog.

One request can ask for several named secrets in one form: masked values,
visible single-line values such as a username, and multi-line values such as a
PEM key, each optionally skippable. They are submitted together and the tool
receives one path per name. A name that is already stored is shown as reused,
with a **Replace** choice. The prompt and field descriptions render as sanitized
Markdown, so the agent can link the page where a token is created. Both need a
coordinator and extension that negotiate `secretForms`; otherwise prompts stay
plain text and a multi-secret request returns an error without asking.

The value travels through the authenticated file relay, without entering chat,
command history, coordinator storage, browser recovery or notifications. Secret
files cannot be downloaded or exported through the dashboard. They are removed
within one hour while Pi is running, on session disposal, or during the next
initialization of that conversation after a crash. Delete them after use. Up to 32 files of
16,384 characters each may be held per conversation.

Commands should consume the file directly without printing its contents, shell
tracing, or placing the value in arguments. Reading or echoing it through an
ordinary tool would put it in the transcript. The file is accessible to processes
running as the Pi host user. Declining or switching sessions clears the masked
field; it is intentionally not recoverable.
