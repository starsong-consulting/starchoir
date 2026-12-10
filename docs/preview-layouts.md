# Preview layouts

A preview layout is one preview window made of frames: media to compare, text beside a
player, a list or folder that loads files into other frames. Agents write a layout as a
JSON file named `*.starchoir-preview.json` and link it like any other file. People build the
same thing in the browser with "Open in a layout" in a file or folder preview.

## Example

Three takes of a song beside its lyrics, saved as `takes.starchoir-preview.json` next to the
`renders` folder:

```json
{
  "starchoirPreview": 1,
  "title": "Taktgeber vocal takes",
  "root": { "type": "row", "children": [
    { "type": "compare", "playback": "sync", "items": [
      { "path": "renders/taktgeber-vocals-v1.mp3", "title": "Take 1" },
      { "path": "renders/taktgeber-vocals-v2.mp3", "title": "Take 2" },
      { "path": "renders/taktgeber-vocals-v3.mp3" }
    ] },
    { "type": "file", "path": "lyrics/taktgeber.md" }
  ] }
}
```

## Format

The file holds `starchoirPreview` (always `1`), an optional `title`, `root`, a frame, and an
optional `maximized`, the id of a frame to open filling the window with the others hidden.
Every frame has a `type` and may have a `title` and an `id` (letters, digits, `-`, `_`).

| Type | Fields | Shows |
| --- | --- | --- |
| `row`, `column` | `children` (one or more frames), optional `sizes` (one relative weight per child) | Frames side by side, or stacked |
| `file` | optional `path`, optional `view` | Any file, with the viewer its own preview uses: audio with a waveform, video, a zoomable image, PDF, HTML, Markdown, text, 3D models, office documents and archives. Without a path it starts empty, as a target for a list, a folder or a dropped file. `view` is `preview` (the default), `source` or `split` for Markdown and HTML |
| `compare` | `items` (1 to 16 of `{ "path", "title"? }`: audio, video or images), optional `view`, `playback` | The takes side by side (`"view": "grid"`) or one at a time with a picker (`"single"`). Two images can also lie over each other, with a line to drag between them (`"swipe"`) or the second faded over the first (`"onion"`) |
| `list` | `items` (1 to 200), optional `target` | Items that load into file frames |
| `folder` | `path`, optional `target` | A folder to browse; a tapped file opens in a file frame |
| `note` | `text` (Markdown) | Inline text |

Without `sizes`, the frames of a row or column share it equally, except that players,
lists and folders take only the room they need.

`playback` on a comparison is `solo` (starting one take pauses the others, the default
for audio), `sync` (as solo, and the new take starts at the position of the one that was
playing), `together` (all play, pause and seek in step, with only the selected take
audible; the default for video) or `free`. Images ignore it.

A list item is `{ "path", "title"? }`, which opens in the list's `target` frame, or
`{ "title", "open": { "<file frame id>": "<path>", ... } }`, which loads several frames
at once, for example a song into one frame and its lyrics into another. A `target` names
a `file` frame by `id`. Without one, a file opens in the frame that already shows the
same kind of file, or else in an empty one.

Paths are absolute, or relative to the layout file's folder. URLs, UNC shares and control
characters are rejected, as are unknown frame types, duplicate ids and targets that are not
file frames. An invalid layout
opens as text with the reason shown above it. Opening a layout grants no file access:
each file loads under the session's usual approvals.

## In the browser

A layout is a tiling workspace. Rearranging never reloads a frame: audio keeps playing,
and scroll position and zoom stay as they were.

Starting one:

- "Open in a layout" in a file preview opens that file with the other files of its
  message or folder: audio and video become a comparison (so do several pictures), other
  files a viewer with a list. In a folder preview it opens the folder beside an empty frame.

With the mouse:

- Drag the line between two frames to resize them. Double-click it to make the frames of
  that row or column equal.
- Drag a frame by its header onto another frame: the center swaps the two, an edge moves
  the frame to that side. The border of the whole layout docks it along that side. A
  highlight shows where it will land; Escape cancels.
- Drag a file from a list or folder frame, the Files drawer or a link in a message onto
  a frame to open it there, onto a comparison to add it as a take, or onto an edge to
  give it a frame of its own.
- Double-click a frame's header to maximize it, and again to bring the others back.
- The close button removes a frame; Undo brings it back.

With the keyboard, while the focus is in the layout:

| Keys | Action |
| --- | --- |
| Alt+Arrow | Focus the frame in that direction |
| Alt+Shift+Arrow | Swap the focused frame with the one in that direction |
| Alt+Enter | Maximize the focused frame, or restore |
| Alt+\ and Alt+- | Add a frame beside, or below, the focused one |
| Alt+W | Close the focused frame |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo layout changes |
| Arrow keys on a focused divider | Resize (Shift for larger steps, Home and End for the limits, Enter to equalize) |
| 1 to 9 in a comparison | Switch takes |

Image zoom keys (+, -, 1, F, W, Z) act on the focused frame.

The window's footer holds the layout controls:

- "Arrange frames" applies a preset in one click: single, 2 side by side, 2 stacked,
  3 columns, 2x2 grid, media plus text, list plus viewer. Presets keep every frame;
  spare ones stack in the last slot and missing ones start empty.
- "Undo layout change".
- "Save layout" downloads the current arrangement as a `.starchoir-preview.json` file, copies
  it as JSON, or resets to the original layout.
- "Open in a browser window" moves the layout to a window of its own.

Each frame's options menu offers the same moves for touch screens: add a frame beside or
below, move it left, right, up or down, switch rows and columns, and remove it. An empty
frame takes a typed path or becomes a folder. In a folder frame, the plus button adds a
file to the layout: media joins the comparison, anything else gets its own frame.

A rearranged layout is remembered in the browser for its conversation and comes back
when the layout is opened again, until the layout file itself changes.

The window: a layout opens docked beside the conversation, in the wider part of the
split. "Expand preview" (or a double-click on the window's title bar) fills the
workspace; undocked, it floats in a larger window than a single file.

Audio shows a waveform: click or drag it to seek, or focus it and use the arrow keys.
The takes of a comparison share one time scale, and with "Same position" every waveform
marks the selected take's position and a seek moves all takes. The switch in the
comparison's header shows a spectrogram instead of, or below, the waveforms. Files over
128 MiB or 48 minutes (32 MiB or 12 minutes on a phone) play without one.

A narrow window or a phone shows one frame at a time, with a tab for each. Swipe
sideways, tap a tab or press Alt+Left and Alt+Right to switch. Frames are added and
removed from the options menu, and comparisons show one take at a time.
