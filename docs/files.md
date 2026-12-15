# Files and secrets

Files stay on the machine where the session runs. The dashboard uploads to that
machine, previews and downloads from it, and relays the bytes through the
coordinator without storing them. All of this requires content sharing for the
session.

## Upload files

The paperclip next to the composer (Cmd/Ctrl+Shift+U), dropping files on the
composer, or pasting an image uploads files of any size to a private folder for
that conversation on the session's machine. A marker such as `[Image 1]`
appears in your message right away, with a card showing progress. When you send,
the markers become links to the uploaded files, and the message waits until the
uploads finish. Uploading alone does not start a turn.

Pasted and dropped PNG, JPEG, and WebP images over 2048 pixels on their longest
edge or over 4 MiB are resized or recompressed in the browser when possible
before upload starts. If the attachment is handed off before preparation finishes,
the original is uploaded. GIFs, SVGs, and files chosen with the paperclip are
unchanged.

Uploads continue when you switch sessions, and can be paused and resumed. If the
page reloads during an upload, the message is held: recall it, choose the same
file again, and the upload resumes where it stopped. If the image was resized,
the browser prepares it again and checks the resulting bytes before resuming.

Uploaded files are private to the session user (mode 0600). Unfinished uploads
are removed after ten minutes and finished ones after 24 hours, unless the Pi
conversation still links them. Copy a file elsewhere if you need it longer.

## Scratchpad

Supported sessions have a Scratchpad tab in session details. The operator and
agent can edit the same Markdown file in the agent's private state directory,
outside the working repository. The agent receives its path in its Starchoir
instructions. Save notes to write them; the last write wins. Unsaved editor text
is not replaced by updates from the agent. Notes are limited to 32,768 characters.

## Previews

A link to a local file in a message, such as `[Report](reports/result.pdf)` or an
absolute path, opens a preview pane with a download button. Agents write these
links when they mention files. Relative links inside a Markdown document resolve
from the directory containing that document.

**Refresh preview** in a file preview loads the file again. When the session that
shares the file changes it after the preview loaded, the preview says "... has
changed since you opened it" with a **Refresh** button. Write and edit tool calls
count automatically; a session that changes files another way, such as a render
or build, tells the dashboard with `mark_file_changed`.

Select **Reply** in a file preview to comment on it. Open other files from the
same session to add more comments. In an audio or video preview, each time you
start writing the comment begins a new line with the playback position, such as
`[1:15]`, so the session knows which moment you mean. **Review others** lets you
edit the batch.
Select **Send** or press Cmd/Ctrl+Enter to send one message with the file paths
and comments to the session named beside the button. Send before reloading the
page: unsent comments stay in the current tab's memory.

Supported previews:

- Images, SVG, and audio and video with the browser's controls. **Open
  miniplayer** keeps playback going in a small bar while you read.
- PDF with search, zoom and selectable text.
- Text and code, Markdown, CSV and TSV as tables, and JSON, JSONL, YAML and TOML
  as collapsible trees.
- HTML as a static page, with **Open interactive** for a sandboxed copy that can
  run its scripts.
- 3D models (STL, 3MF, STEP, Blender) and KiCad boards and schematics.

If the extension or MIME type is unknown, the dashboard checks the first 64 KiB for UTF-8 text. This also works for files without an extension. Unknown formats that look binary remain download-only.

Downloads always deliver the complete file. Windows
drive links such as `file:///C:/exports/report.pdf` work on WSL machines.

An agent can also compose several files into one window, for example two takes
of a recording side by side, with a [preview layout](preview-layouts.md).

![A Markdown file preview beside an Antigravity conversation](assets/screens/preview.webp)
A Markdown file from an Antigravity session, previewed in a pane beside the conversation.

## Share a folder

By default the dashboard can open files in the session's working directory and
its upload folder. To share another folder, the agent calls `export_folder` with
the folder's absolute path and links it with a trailing slash:

```markdown
[Results](</home/me/project-output/results/>)
```

The link opens a folder browser with thumbnails, without sending the folder's
contents to the model. Grants belong to that conversation: they survive reloads,
but forks and new conversations do not inherit them. `export_folder` with
`{"action": "list"}` shows them, and `{"action": "remove", "path": ...}` revokes
one. Starchoir's own state directory can never be shared.

Every path is resolved on the session's machine and must stay inside the working
directory, the upload folder or a shared folder. Symbolic links count only when
their target stays inside.

## Secrets

When an agent needs a token or password, it calls `request_secret`. The dashboard
shows a masked field, and sometimes several named fields in one form, with the
agent's explanation and a link to where the credential is created. **Provide
secret** writes the value to a private file on the session's machine; the agent
receives only the file's path. **Decline** cancels the request.

![A masked secret request in the dashboard](assets/screens/secret.webp)
A secret request for a storage access key. The value goes to a private file on the session's machine.

The value does not enter the conversation, the coordinator's database,
notifications or the browser's saved input. Secret files cannot be downloaded or
shared through the dashboard. They are removed when they expire (after an hour,
or up to seven days if the agent asks for longer), when the session ends, or
after a crash on the conversation's next start. A secret given a name
can be reused by the same conversation until it expires; the form shows it as
reused, with **Replace**.

The file is readable by processes of the session's user. Agents should pass it to
commands directly and not print it. Reading it with an ordinary tool would put the
value in the transcript.
