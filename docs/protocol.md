# Protocol v1 and persistence

Schemas: `packages/protocol/src/index.ts`. Golden examples:
`packages/test-fixtures/protocol-v1.json`. JSON objects are strict: unknown keys,
protocol versions, unsupported kinds, binary WS messages and oversized frames are denied.
HTTP/WS maximum is 32 KiB (UTF-8) except content frames, which have a 24 KiB limit
including their envelope; prompt text additionally has a 16,000-character
limit. Machine labels are 256 characters; cwd is 4096 characters, with controls replaced.
Pi compatibility is assumed by default; optional features use capability flags.

The optional `summary.tmuxSession` is the session name probed asynchronously from
`TMUX_PANE`, refreshed at most every 30 seconds. It is omitted outside tmux or if
the probe fails; the dashboard displays it in session details.

## Authentication and identity

1. Coordinator CLI writes a random 256-bit token to a 0600 file, with a ten-minute
   expiry. SQLite stores only its SHA-256 hash. API redemption atomically deletes
   it and registers an Ed25519 public key and bounded machine label.
2. Agent CLI stores the private key locally, never in session entries. It sends
   the enrollment token only in a TLS-protected POST body (`/api/enroll`). HTTP is
   permitted exclusively for loopback origins. Enrollment rejects browser Origin.
3. `/agent` accepts non-browser outbound WebSockets only, without Origin. Server
   sends a random challenge nonce, agent replies with `hello` and an Ed25519
   signature over `pi-remote-v1\n<nonce>\n<machine>\n<runtime>`. The nonce is single-
   connection and expires after fifteen seconds. No credentials in URLs or headers.
4. `hello` includes an informational Pi version and a summary. Server checks credential,
   revocation, signature and runtime binding before registration. A runtime cannot
   name multiple local sessions or take over an already-connected socket.

Inventory key = machine UUID + runtime UUID + Pi local session ID. This separates
identical local IDs across machines and concurrently resumed files/processes.
A fresh runtime UUID is generated for each `session_start` (including reload,
new/resume/fork); shutdown closes its socket and ledger handle. Network reconnect
preserves runtime UUID. Optional local tmux launches start fresh Pi TUIs, whose
extensions authenticate and register through the same agent protocol. There is
no adoption operation.

## Conversation labels

`GET /api/inventory` includes `labels`, a monotonic `labelsVersion`, and each
session's optional `labelId`. Assignments are stored by machine and local
conversation ID, shared across devices and runtime replacements. They do not
change session names, recency, model input or files.

Same-origin administrators may `POST /api/labels`:

- `{action:"save",id,name,color,revision,session?}` creates or updates a reusable
  label, optionally assigning it atomically. New labels use revision zero;
  updates require the displayed revision or return 409.
- `{action:"assign",session,label}` sets an existing label or clears it with null.
- `{action:"delete",id,revision}` deletes the definition and its assignments,
  leaving conversations unchanged.

The response is fresh inventory. Labels have UUIDs, names of 1-48 characters,
no control characters, and a preset color or validated six-digit `#RRGGBB` color.
The browser offers 22 presets, a custom picker and contrast-aware initials in
swatches. Arbitrary CSS color expressions are rejected. Names are unique
case-insensitively. Storage is bounded to 100 labels and 10,000 conversation
assignments. Older inventory responses cannot roll back confirmed labels in the
browser. The device-local sidebar view preference does not affect ranking within
a label section or the independent Jump ranking.

## Session launch HTTP API

Authenticated, same-origin administrators may `POST /api/launch` when
`STARCHOIR_LAUNCH_SESSIONS=on`. The strict JSON body is `{ id, cwd, machine?, name? }`: a
request UUID, existing absolute directory or `~`/`~/` path (1-4096 characters,
no control characters), optional enrolled machine UUID, and an optional trimmed
session display name (1-120 characters, no control characters). Omitting `machine`
launches on the coordinator host. `~` expands on the launcher, not the coordinator.
Unknown keys, executable names, shell commands and Pi arguments are not accepted.
Inventory reports `launchSessions` and `launchTargets` for dashboard discovery.
A connected client advertises `hello.launchSessions`; remote launches use the
runtime-scoped `launch_session` control and a durable local launch ledger. Its
optional `name` is sent only to brokers advertising `hello.namedLaunchSessions`;
`launchTargets[].named` reports that support. Names use Pi's literal `--name`
argument, independently of the generated tmux session name. An unavailable or revoked destination rejects rather than falling back locally.
The browser cannot submit `launch_session` through `/api/control`.
`STARCHOIR_LOCAL_LAUNCH_SESSIONS=off` disables only coordinator-local process
creation; inventory reports `localLaunchSessions: false`. Requests without a
machine are denied, while connected-machine launch/resume/migration remains enabled.

Responses contain `{ id, tmuxSession, status }`. A new launch returns HTTP 202
with `launched` (tmux accepted the request), `accepted` (remote dispatch), or
`uncertain` (inspect the host).
Concurrent duplicates can report `launching`. Repeating an ID returns HTTP 200
with its recorded outcome; reusing an ID with different data returns HTTP 409.
Records in SQLite precede process creation, survive restarts, and are never
replayed. Interrupted `launching` records become `uncertain` at coordinator
startup. tmux acceptance does not imply successful Pi startup or registration.
The generated name is `starchoir-<request-uuid>`. Audit retains a request hash,
name, time and status for 90 days, capped at 10,000 records; new requests are
limited to five per minute. See [launching sessions](launching.md).

The launched process receives `STARCHOIR_LAUNCH_ID`. Its first conversation binds
that ID in process-local environment state, which survives extension reloads but
does not follow `/new` or forks. The optional summary `launchId` lets the initiating
dashboard select exactly one connected, controllable matching session, without
matching by working directory or connection order.

A cross-harness launch additionally supplies `handoffFrom` (source runtime session
address) and the owning machine. After an exact linked registration, the dashboard
can submit a `source_archive` control with the linked source local ID and optional
instruction (empty string when omitted). Admission checks the persisted same-machine
link, idle destination, and its `x-starchoir-source-archive: 1` capability. The command
uses the normal runtime-scoped ledger and command receipt lookup. `rejected_archive`
means the owning host could not resolve an installed reader and unique indexed
conversation. Destinations advertising `x-starchoir-exact-source-archive: 1` receive a
command-only `archiveLookup`. Pi-source handoffs additionally require
`x-starchoir-pi-source-file: 1`. Only the exact registered destination of the launch
can receive the source runtime's registered session file and matching cwd. The
file must match the path at launch; the browser cannot supply these fields.
The destination verifies the Pi filename, session directory, file owner, mode,
and header ID/cwd before accepting the pointer. For ACP the host keeps a private immutable snapshot for
the handoff turn. Codex gets the path and byte boundary for use under its
existing permissions. Neither route discovers files or grants filesystem
access. Non-Pi sources retain indexed lookup.
Stopping a held switch preserves its rejection reason and pending input.
No archive content is included in the command or coordinator ledger.

### Conversation records

Pi, Codex dynamic tools, and the agy and Claude session MCP servers expose `conversation_record`. The
agent offers `x-starchoir-records: 1`; a matching coordinator acknowledges `records`
in `registered`. A `record_request` contains a correlation UUID and a strict
`operation`, never an address. Only the authenticated agent's own conversation
is accessible. The read-only dashboard endpoint `POST /api/conversation-records`
accepts `{session}` with view permission. Session details fetches on open;
records do not travel with inventory or peer discovery.

List with `{"action":"list"}`. `read` takes a key. `create` and `update` take a
key, kind, value and the collection's `expectedRevision` (initially 0). Example:

```json
{"action":"create","key":"investigation","kind":"bretto_card","value":{"workspaceId":"team","boardId":"work","cardId":"123","label":"Investigation"},"expectedRevision":0}
```

`remove` takes a key and expected revision. An exact retry of the last accepted
mutation returns its result without advancing the revision. After an intervening
mutation a stale write conflicts; list again before deciding what to change.
Keep up to 16 records per logical conversation and 10,000 collections per
coordinator. Keys and card identifiers are 1-96 ASCII letters, digits, underscores
or hyphens. Labels are optional plain text up to 120 characters. A Bretto record
is a reference supplied by the caller, never an API credential, verification,
project assignment or sync mapping. Opening a card uses the viewer's own Bretto
access. Removing a record only detaches the link.

Records use the enrolled machine and durable local conversation ID. A seamless
switch transfers exclusive access when its archive receipt confirms cutover;
retired sources cannot write through their old runtime or a reload. An ordinary
linked handoff starts with independent records. Codex resumes its saved dynamic
tool catalog: threads created without this tool need a new thread to add it.

### Handoff transcript queries

Antigravity and Claude Code accept MCP archive queries only during the handoff turn. No query takes
a source key, path, glob, regular expression, or shell command. Selection does
not send transcript text to the model. For Pi the host clones the verified
file descriptor into a private temporary directory and unlinks the copy once
opened. Where reflinks are unavailable, this costs one file copy and temporary
space equal to the source. Native queries share one read-only SQLite transaction
on the verified ccrider session; a resync cannot change the answers mid-turn.

| Tool | Input | Result |
| --- | --- | --- |
| `recent_source_messages` | optional `limit` | Newest nonempty user/assistant text, newest first. |
| `search_source_archive` | `query` (1-256 characters); optional exact `role`, `type`, inclusive ISO datetimes `since`, `until`, `limit` | Newest case-sensitive literal matches, with a snippet around the first occurrence. Time-filtered searches exclude records without a recognized timestamp. |
| `read_source_entry` | exactly one `id` or Pi line-start byte `offset`; optional `context` (0-3) | Target and that many neighboring records per side, in file/sequence order. |
| `read_source_archive` | `{}` or `{offset}` | Up to 8192 UTF-8 bytes of text; pass `nextOffset` back unchanged if present. |

Lists default to 6 entries (maximum 12), with at most 768 characters of text
each. Entry previews contain at most 2048 characters each. Pi scans backward
from EOF for recent messages, literal matches and IDs; an offset lookup seeks
directly. Pi matches `message.role`, the enclosing entry `type` and timestamp,
using text blocks or string content for messages and JSON text for other
entries. Thinking, tool-call arguments and image blocks aren't message text.
Malformed or over-1-MiB lines are skipped in list results (`skipped` counts them
in the part scanned); offset lookup identifies such lines and the raw byte
cursor can still read them. No full-file parse or in-memory index is needed.

Native queries use ccrider `text_content`, message UUID, type, sequence and
provider timestamp, not the original provider JSON or `view` markdown. Role is
available for `user` and `assistant` message types. Time filters recognize
zoned ISO datetimes and ccrider timestamps with a numeric zone offset. Native
entry reads use UUIDs only: there are no source-file offsets in the index. The
legacy page stream contains indexed message texts in sequence order separated
by newlines. All offsets belong to the selected snapshot only.

### Saved session templates

Authenticated viewers can read `GET /api/session-templates`; same-origin
administrators can save/delete templates with `POST /api/session-templates`.
Templates are coordinator-shared SQLite metadata with an ID, pinned enrolled
machine ID, directory, default session name, optional label ID and revision.
At most 100 are retained. Writes validate machine enrollment, label existence,
launch-directory syntax and name bounds, and reject stale revisions.

Choosing a template only fills the launch form. Its name remains editable; no
prompt, directory creation or session launch happens automatically. An unavailable
saved machine never falls back to the coordinator host, and a removed label must
be resolved before launching. Existing directory preflight and launch request
idempotency apply. Saving/deleting a template does not alter existing sessions.
Older coordinators omit `inventory.sessionTemplates`, hiding template controls.

### Cross-machine session migration

Migration requires a connected, current extension on the source and destination,
`hello.migration`, enabled content sharing, and enabled session launching. Inventory exposes each session's
`migration` capability and each launch target's migration availability. A source
must be idle, with no pending messages; the destination broker can keep working.

Administrators use same-origin authenticated requests:

- `POST /api/migration-preview`: `{ id, session, machine, cwd, paths }`. `paths`
  selects relative workspace files/directories, `["."]` selects the workspace,
  and `[]` selects only session history. The destination directory must be new
  and its parent must exist. A preview binds both live runtime identities and
  expires after ten minutes. Reusing an ID with different input rejects.
- `POST /api/migration-start`: `{ id, approved: true }` starts that exact preview.
  It returns immediately; duplicate starts return the stored status, never replay.
- `POST /api/migration-status`: `{ id }` reports preview, byte progress and status.
- `POST /api/migration-cancel`: `{ id }` releases an unstarted preview.

The `migration_plan` agent tool saves suggested workspace paths in a branch-local
custom session entry, exposed as `summary.migrationPaths`. It does not transfer
anything; the dashboard requires separate approval of the preview.

The source snapshots the full session header and tree, including custom entries,
model/thinking state and compaction history. A custom marker points to the active
leaf so the destination opens the selected branch. The imported header uses the
destination cwd; historical message contents and paths are not rewritten. The
session ID is preserved and scoped to the destination machine. Host credentials,
global Pi settings, browser drafts and external extension storage are not copied.

Selected regular files include hidden and uncommitted files and ordinary `.git`
metadata. Symlinks, special files, `node_modules`, `.venv`, `__pycache__`, `.cache`,
and worktree `.git` redirect files are excluded and shown in the preview. No
external link target is followed. Executable files retain owner execute permission;
other imported files are private. Empty directories are not part of the file snapshot.
Previews show up to 80 filenames within a bounded byte budget; narrow the selection
when additional filenames are omitted.

A manifest with SHA-256 file digests and the session travels as sequential 128 KiB
chunks over the existing authenticated outbound connections. The coordinator does
not persist payloads. Files are streamed into and out of the snapshot, so its size and
file count are not capped. Source session state and selected file contents are checked before
transfer and again before destination commit. The destination reserves a new
workspace exclusively; imported paths cannot overwrite files or traverse links.
A durable destination receipt precedes import and tmux launch. Restarts, disconnects
or uncertain operations are never retried automatically. An interrupted destination
may retain an incomplete directory for inspection; a new request requires a new
path. Temporary payloads are released, with abandoned payload cleanup after one
hour. Migration metadata and launch receipts are retained for 90 days.

`launched` means tmux accepted the destination process, not that Pi registered.
`STARCHOIR_LAUNCH_ID` correlates the new connection with the initiating dashboard.
The source process and workspace remain intact; end the source after verifying the
destination. Neither the coordinator nor an agent silently shuts it down.

### Conversation resume

Authenticated same-origin administrators may `POST /api/resume {id,session}` under
the same launch opt-in and limits. `session` identifies a persisted inventory row;
its machine, cwd and local ID determine the target. Unknown keys are rejected.
Inventory exposes `resumable` and an unavailable explanation. Connected copies of
the conversation block dispatch. Local launches require a protected local machine
configuration whose public key matches enrollment. Otherwise, a fresh connected
client on the original machine must advertise `hello.resumeSessions=true`.

The coordinator sends that client a scoped, expiring, sequenced command with
`control: {kind: 'resume_session', cwd, targetId}`. This kind is internal to the
resume route and rejected by `/api/control`. The receiving client durably records
intent in `launches/ledger.sqlite` before launching tmux, independently of its own
Pi work, and returns `invoked` only when tmux accepts the request. The coordinator
maps this to launch status `launched`; dispatch initially reports `accepted`.
Disconnect, timeout and coordinator restart leave uncertain outcomes. Repeating
an ID reads its recorded status and never reroutes or replays a request.

The generated tmux name is stable for machine/conversation, preventing concurrent
resumes with different request IDs from starting duplicate tmux sessions. Pi uses
literal `--session <targetId>` arguments and receives the same launch correlation
environment as fresh launches. The dashboard follows only the attributable runtime.
An offline conversation does not prove its original OS process exited: the user
must confirm that before starting another one.

### Separate session branches

`POST /api/branch {id,session,target?}` creates a separate Pi session and tmux on
that exact live source's machine. `target` selects an immutable session entry;
omitting it snapshots the current leaf. Administrator authentication, same origin,
launch opt-in, rate limits and `hello.branchSessions=true` are required. Direct
`branch_session` commands through `/api/control` are rejected. Old coordinators
negotiate away the capability without losing other supported metadata.

The agent records durable intent before opening an independent session-file
reader and calling the SDK's branch-copy API. It never switches, aborts or waits
for the running manager. The copy includes the selected entry, inherits context,
and starts idle with no prompt replay. Its new session ID, private file and
launch-correlated tmux are independent; workspace files remain shared. Labels
carry over through launch metadata, while session-scoped file grants do not.
Retries of the same ID cannot create another copy or launch. The dashboard
selects only the attributable new runtime and preserves the original draft.

### Thread completion and archive

Threads are durable by default. `thread_create({ephemeral:true,...})` opts one child into automatic cleanup. `thread_report({text,done:true})` notifies its parent that the child considers the assignment complete. A blocked or ordinary report does not request cleanup. The family picker shows ephemeral and reported-done status; `thread_family({lifecycle:true})` returns both flags. Existing tools keep the old response shape if they omit that option.

Only an ephemeral child with a recorded done report is automatically ended, on a fresh idle heartbeat with no queued input, pending controls, question, approval, terminal UI, background jobs or running descendants. This sends a normal end, never force quit. Archival waits for the host's invoked end receipt, including after coordinator restart. An uncertain end is not replayed. A durable thread stays open until explicitly ended. **End and archive** on a session or thread uses the family-end rules and preserves history and pins. **Archive from sidebar** hides a conversation without ending it. The X on a workspace tab or pane only closes the view. Maximizing a pane temporarily hides the other panes without changing the saved split layout.

### Thread startup settings

`POST /api/threads/create` and the `thread_create` peer operation accept an
optional `thinking` level, alongside the optional `model`. The coordinator
applies the model first, then sends the existing `thinking` control to the child
and waits for acknowledgment before delivering the brief or source archive.
For Antigravity, a legacy Gemini ID such as `agy/gemini-carbon` maps to its
`agy/gemini-4-carbon` counterpart only if the child advertises the latter and
not the former. If the requested model cannot be applied, the coordinator holds
the startup input. The dashboard shows the failure and `thread_family({startup:true})`
includes `startupModelError` with the requested model.
The dashboard offers native levels reported for the selected model by that
harness on the target machine. With no explicit level the child keeps its own
default. The dashboard owns `/thread [brief]` across harnesses; Alt+T uses the
focused pane's current draft and clears it only when an unchanged draft was
used to start a thread.

## Agent wire frames

### Queued-message recovery

Browser outboxes retain delivery IDs and FIFO order across reconnects. When a
message's outcome is missing from the inventory's latest 100 commands, the
browser uses authenticated `POST /api/command-receipts` with up to 20 exact
command/session IDs. The coordinator returns only those scoped administrator
message statuses, without text. For uncertain commands whose original runtime
is still connected and advertises `receiptLookup`, it asks that exact runtime
for persisted ledger outcomes. Only a matching command ID, sequence, session
and runtime can change an uncertain status. A known invocation releases the
next message without replaying the first. Missing, reserved-only or still
uncertain ledger entries remain held for user review.

An absent command can be marked `not_recorded` only after its browser creation
time is older than the 30-second admission TTL plus five seconds, and still
within the coordinator's 90-day command-retention window. Such a message can
be queued with a new ID after a fresh inventory; later messages remain FIFO.
Other absent IDs remain unknown. No recovery lookup sends a model prompt, and
old agents/coordinators retain the existing conservative uncertainty behavior.

All frames contain `v: 1`, `type` and only fields in the shared schema:

| Direction | Frame | Meaning |
| --- | --- | --- |
| server to agent | challenge | Fresh nonce |
| agent to server | hello | Machine, runtime, signature, version, summary, optional `content`, `advancedControls`, `resumeSessions`, `thinkingControls` and `thinkingWhileBusy` capability flags |
| server to agent | registered | Heartbeat interval (default 5s) and, when content sharing is enabled, a capture generation |
| agent to server | heartbeat | Current local ID, full cwd, optional name/model/thinking level and bounded available model IDs, state, pending boolean |
| agent to server | event | Allowlisted lifecycle label plus optional bounded tool metadata; no original event payload |
| agent to server | content | Capture generation, monotonic sequence, dropped counter and one normalized content row |
| agent to server | media | Capture generation, tool row id, sequence, allowlisted image mime type and base64 payload |
| agent to server | question | Active `ask_user_question` request or `null` when its dialog closes |
| server to agent | question_answer | Selected option indices, optional custom text/notes, or decline for the matching request UUID |
| server to agent | command | UUID, runtime/local ID, monotonic sequence, issue/expiry times, control |
| agent to server | result | Command UUID, sequence, fixed outcome |
| server to agent | revoke | Stop the connection |

Pi peers offering `X-Starchoir-Background-Activity: 1` may send `summary.background`
after `registered.backgroundActivity: true`. `jobs` and `subscriptions` count
owned work reported by the [local owner adapters](../integrations/background-activity/README.md).
`blocking` means the only executing tools are blocking background waits. Omit
`background` when there is nothing to report. The coordinator keeps this field
on the live connection only. Command eligibility uses `state` and `pending` as usual.

The optional summary `createdAt` is the Pi session-header creation timestamp in
Unix milliseconds. It is stable across reconnects and extension reloads and
provides sidebar recency before any conversation activity. Inventory adds an
`orderAt` timestamp, persisted by machine and local conversation ID. It advances
on completed assistant responses, settled turns, waiting-for-input transitions and
completed compaction. User messages, submitted answers or secrets, input receipts,
run starts and ordinary tool activity do not promote conversations.
Completion events advance it immediately, even before the matching idle heartbeat
or while other work is queued. Quiet-state transitions cover missing completion
events. Tool activity, heartbeats and reconnects do not advance it. Already-shared
history restores original message times, not the time it was replayed.
The dashboard sorts descending `orderAt`; connection state only breaks timestamp
ties, followed by stable label and identity ties. All browsers use this
coordinator-owned value rather than browser-local observation times; it survives
runtime replacement and server restarts. Newly launched sidebar rows are an
explicit exception: they remain pinned with a New marker until first selection,
then join the ordinary timestamp order. History-search results retain match order.

Summary states: idle, working, waiting_for_user. Coordinator liveness is separate:
online until three heartbeat intervals, then stale (not controllable); disconnect
or six intervals means offline. Explicit disconnect immediately disables controls.
Agent reconnect uses exponential backoff and jitter up to about 37.5 seconds;
protocol/auth denial requires local reconnect after repair. The agent allows
15 seconds for the WebSocket handshake and 20 seconds for authentication. Its
45-second pong watchdog catches half-open connections. Revocation is checked on each frame/control and at least
once a second, terminates active sockets and denies reauthentication.

Activity is normalized run/tool start/end, wait/resume, tree change and compaction
labels, capped at 100 entries per connected runtime. Tool entries carry only an
opaque correlation ID, a bounded tool name, phase and duration; original event
payloads, UI titles and error strings are never forwarded as metadata.

### Live content frames (opt-out, on by default)

Content sharing is a separate, explicitly documented stream. It is enabled unless
the extension runs with `STARCHOIR_CONTENT=off`, in which case `hello.content` is
false, the server records the capture as `disabled`, and no capture generation is
granted. A hello without the flag is treated as a legacy extension (`legacy`).

When enabled, the extension streams user and assistant text and compact tool
activity from every connected session. Registration sends a chronological suffix
of up to six recent rows in its first frame, within a 20 KiB batch budget; a large
latest row stands alone. Coordinators without batching receive only the latest
row initially. Older messages remain available through history pagination from
the actual snapshot boundary. When the initial snapshot does not fill the
visible conversation viewport, the browser requests older pages sequentially
until it fills, reaches the beginning, the user scrolls, or ten automatic pages
have loaded. Manual loading remains available after that bound; ordinary row
and byte limits still apply. Selection starts at the end of the current branch
and only selected tool results' arguments are serialized. Model thinking/reasoning,
signatures, provider metadata, raw nested messages and non-image media are excluded.

Agents advertising `toolDetails` send tool arguments, text output and bounded
details only in response to an authenticated viewer opening a tool. Explicit
searches may request a bounded matching excerpt from a connected agent. Legacy
agents continue to stream bounded tool previews. `GET /api/content?session=&compact=1`
returns grouped metadata, `GET /api/tool-group?session=&group=` returns individual
call metadata, and `GET /api/tool-detail?session=&row=` requests one retained call.
All are scoped to the exact session. The browser refreshes changed background
sessions with at most three concurrent requests and four starts per second; its
LRU cache is limited to 1,000 sessions and 8 MiB, and protects the last 25
selected sessions from background-prefetch eviction where space permits. A separate
8 MiB, 25-entry in-memory LRU keeps loaded older pages and their pagination cursor
for the exact session/runtime and capture generation, so a recent screen returns
immediately when switching back. Both caches are cleared on logout, are not saved
to browser storage, and never bridge capture generations. A tool's raster preview (PNG/JPEG/WebP/GIF,
never SVG) is requested with its detail and sent in a separate media frame; legacy
agents may send previews eagerly. At most one preview is attached per tool, with
one frame per second and at most four queued. `GET /api/media?session=&row=`
returns retained bytes.

Limits: 24 KiB per content frame; 100 conversation/group slots, 500 individual
tool metadata rows and 1 MiB per session; 8 MiB of content globally. Requested or
legacy tool details have separate limits of 1 MiB per session and 4 MiB globally.
Older-history tool metadata has separate limits of 128 KiB per session and 1 MiB
globally. Media is limited to 256 KiB per frame, 4 MiB per session and 16 MiB
globally. Agents flush registration content immediately, then coalesce content
on a 250 ms timer, prioritizing live updates over queued history, with up to
20 rows per frame when the coordinator supports lazy tool details. Eviction,
dropped updates and omitted calls are reported. Recently evicted rows reject late
updates, with up to 500 remembered per session and 20,000 globally.

The last 30 conversation/group slots, capped at 128 KiB, and up to 128 KiB of
requested or legacy tool details per lineage are persisted for offline display,
across 100 lineages. Media is never persisted. In-memory captures are dropped on
disconnect or runtime change; offline sessions use the persisted tail. A wrong
or stale generation is refused. `/starchoir disconnect` stops capture immediately.

Because this content can include prompts, file paths, command lines and tool output,
it is a deliberate disclosure to every authenticated browser session. Counters and
activity remain non-transcript metadata; content rows are previews, not an archive.

## Provider usage

The collapsible sidebar usage panel reads authenticated `GET /api/usage-overview` while open. It groups stored weekly readings by provider and reset window, excludes revoked machines, and returns hourly aggregate activity without conversation IDs or provider credentials. It does not poll provider APIs. Swipe across the sidebar chart or choose a page dot to see the overview, all account curves, or a single account. With a dot focused, use Left/Right, Home, or End. The play icon starts ten-second rotation; choosing a page manually pauses it. The forecast weights measured rates with a 24-hour half-life and includes a weak prior that spans no further use to using the rest by reset. It is shown from the first reading. The band shows one weighted standard deviation in pace, clipped at the quota limit; it is not a calibrated confidence interval.

`hello.providerUsage=true` advertises read-only provider telemetry. Optional
summary fields `usage`, `billing` and `providerIssue` carry numeric session totals,
a subscription/API/unknown billing mode, and the latest canonical provider failure.
Totals follow Pi's session accounting, including nested-tool, compaction and
standalone usage entries. Successful assistant responses and model changes clear
the active failure; user aborts do not establish recovery. Message rows may include
a typed `failure`, including failures with no text or stream-start event. Failed
rows preserve the bounded first diagnostic clause before any partial response.
Structured response bodies contribute only their error message; request payloads,
headers, stacks and debug suffixes are omitted, and credential patterns and URL details are
redacted. Diagnostics are rendered as plain text, with a matching recorded-error
disclosure in the composer. Full provider response bodies remain on the Pi host.

A native bridge advertising `summary.nativeQueue` accepts `prompt` and `follow_up`
from the operator for ordered next turns. Peer input remains idle-only and never
steers or joins this queue. The browser normally holds operator messages in its existing outbox
until idle. The bridge serializes overlapping commands after ledger admission;
queueing one alone does not produce an `invoked` receipt. Disconnect rejects
undispatched bridge entries; the outbox retains the original inputs. Codex also advertises `summary.activeTurnId` once
`turn/start` confirms the turn. A native `steer` must carry that `expectedTurnId`
from submission through dispatch. The bridge checks it and the app-server checks
it again on `turn/steer` for that thread. ACP rejects explicit steering.

`turnRedirect` comes from the bridge's `x-starchoir-turn-redirect` capability. Its
`redirect` control requires text and the exact `expectedTurnId`. The ACP bridge
binds this opaque ID to the outstanding `session/prompt` request. It sends
`session/cancel`, waits for that request's `cancelled` result on the same
connection, then admits the correction ahead of queued work. A normal end,
expired wait, or changed connection cannot trigger the correction.

`humanBatch` requires `x-starchoir-human-batch` and receipt lookup. The browser may
POST compatible unsent inputs to `/api/human-input-batch` for one session. The
coordinator reserves each original command ID in one transaction and sends a
single bounded `human_input_batch` frame. Existing IDs reject the batch without
replay. The host admits every ID to its ledger before making one native prompt;
it publishes separate input rows and reports each result under its original ID.
Consecutive, compatible human commands queued at a non-steering bridge can also
share a prompt. Control/peer sequence gaps and size limits split the group.

For native sessions, `context` is the latest ACP `usage_update` (used/size) or
Codex last-request total and model context window. `usage.total` is separate:
ACP sums reported prompt results, while Codex replaces the cumulative thread
snapshot. The native host retains the latest totals by session ID across resume;
replaying history does not add tokens. Unreported breakdowns and catalog cost
are omitted. Native Codex reads its account allowance through `account/rateLimits/read`
on the existing app-server connection. For Antigravity the open usage panel reads
`agy -p /usage --output-format json` in a separate empty working directory.
Antigravity's changelog documents this as a read-only command since 1.1.11;
the bridge checks the CLI version first. It accepts a zero-turn `usage` report,
reporting separate five-hour and weekly windows for the selected model family.
For Auto or an unknown selection, `pools` carries the allowlisted account pool
names and their windows; `windows` stays empty so neither pool becomes the
session's weekly gauge or history. A captured individual-quota
warning shows its own reset deadline anchored to the original message time;
a replay without that time cannot supply a new deadline. Session tokens,
model catalogs and the warning's countdown do not measure quota utilization.

Authenticated `POST /api/provider-usage {session,refresh?}` requests the selected
provider/model from that exact runtime. `usage_request` binds the runtime, local
session ID, provider and model; `usage_response` returns bounded allowlisted data.
A changed model or socket invalidates the read. At most eight reads are pending;
identical reads coalesce, snapshots use a 60-second cache (15 seconds for forced
refresh/failure), and the cache retains at most 128 entries. Provider HTTP reads
have an eight-second deadline and 64 KiB response bound. The coordinator waits
at most twelve seconds. Provider credentials are resolved only on the Pi host,
for fixed supported vendor endpoints, with authenticated redirects disabled.

Claude usage distinguishes `checkedAt`, when the bridge queried the session,
from `observedAt`, when the account cache was fetched or the model response
was received. Timestamped account snapshots with a matching weekly reset
feed shared history. Undated session estimates and response headers do not.
A newer account snapshot may correct the value downward. The bridge offers
`x-starchoir-usage-provenance`; the coordinator opts in with `provenance: true` on
`usage_request` to receive the new fields.

The browser reads account telemetry for the selected conversation while the tab
is visible, at most once per minute automatically; opening the Usage panel reuses
that reading. Hidden tabs pause reads, selection changes cancel them, and explicit
refresh uses the server's bounded refresh cache. No model work is started. A
reported seven-day window drives the icon's quota-used ring (green below 75%,
amber below 95%, red thereafter) and a compact time-until-reset badge. Hover text
and the panel show the provider's exact reset time. Other window durations are
not treated as weekly. Missing values remain unknown; disconnected, failed,
expired or more-than-150-second-old readings are neutral last-known values, with
no current countdown. Reaching a reset never invents a fresh zero allowance.
Error capture works independently of those reads. Older coordinators can reject
new fields: the agent retries registration with legacy metadata and strips typed
failure fields while retaining their canonical text. Older agents expose neither
account telemetry nor invented zeroes.

## Browser API

Static built React app is served by the coordinator; it polls every two seconds.
`POST /api/login {token,remember?}` exchanges the generated admin credential for
an eight-hour `__Host-starchoir` Secure, HttpOnly, SameSite=Strict, Path=/ cookie.
Explicit `remember:true` uses a 30-day lifetime instead. Session hashes are stored
server-side, so a coordinator restart does not sign the browser out. Logout
revokes the cookie server-side. Startup verifies the existing cookie before
showing a login form; connection errors keep retrying without requiring a token.
The token itself is never persisted in browser storage.

`GET /api/inventory` returns bounded sessions, machines, activity, active questions and last 100 command
records. `POST /api/question-answer {session,response}` accepts a matching live request UUID and
forwards the answer once; it returns 202 for dispatch, not proof that the terminal took it.
`POST /api/control {id,session,requestedAt,control}` accepts a caller UUID and
fresh timestamp. `POST /api/logout {}` ends the login. All requests must have the
exact configured Host. Mutations require exact Origin; GET permits absent Origin
because same-origin browser GETs commonly omit it. Supplied Origin must match;
Sec-Fetch-Site, if present, must be same-origin. No CORS permission is emitted.
Authentication plus explicit principal/permission/owner checks guard APIs.

Single-user v1 has one principal (`local-admin`) with view/control/admin permissions.
There is an ownership seam in authorization and persisted command rows, not a
claim of multi-user isolation. Enrollment/revocation administration is local CLI.

### Model catalogs and readiness

An idle Pi session reports `idle` even when extension UI prompt events are active.
UI prompts label an active run `waiting_for_user`; native pending messages remain
an independent blocker for model changes. Model dispatch checks Pi's public idle
and pending-message APIs. Thinking uses Pi's synchronous setter without an idle
guard; the `thinkingWhileBusy` capability advertises this behavior to browsers.

Agents with `hello.modelCatalog=true` answer `models_request` with ordered `models`
chunks (revision UUID, offset, up to 80 keys, completion and omitted count). Frames
remain limited to 32 KiB. Catalogs are requested by authenticated
`GET /api/models?session=` rather than being embedded in every inventory poll.
The agent awaits Pi's public registry refresh with network discovery enabled and
a 15-second deadline before reading availability. Only one catalog refresh is in
flight per client; disconnect cancels it and suppresses stale transfers. Provider
failures preserve Pi's cached snapshot. The summary list is a bounded bootstrap,
not the full catalog.

Complete catalogs replace prior revisions atomically. Limits are 20,000 keys/
2 MiB per catalog and 8 MiB across cached/in-flight catalogs; disconnect discards
catalogs. The chooser identifies loading, legacy agents and omitted identifiers
explicitly. Only configured-auth models from Pi's available registry are exposed;
keys contain provider/id, never credential or provider configuration objects.

### File transfers

The agent advertises `hello.files` only when file operations and content sharing
are enabled. Authenticated, same-origin `POST /api/files` accepts `{session,
operation}`. The coordinator binds a `file_request` to the registered runtime and
local conversation id; only that socket can satisfy its `file_response`. No RPC is
sent to legacy or metadata-only agents. Disconnection/timeouts return unavailable,
not success. Uploads do not invoke the model or alter the native message queue.

The composer accepts multiple files from the attachment picker or a file drop;
clipboard images share the same serial upload queue. More files can be added while
uploading, with at most 100 waiting files; older agents accept files up to 20 MiB. Folders
are not traversed. Numbered markers are inserted at the original selection when
queued, with a separate bounded draft mapping for names, UUIDs, paths and upload
checkpoints. Completion updates metadata only. Sending a message with unfinished
attachments saves it in the local queue and transfers uploads to a background task.
Links are expanded only after every upload finishes; later messages for that
conversation wait. Failed or interrupted uploads need attention. Recall the message
and choose the original file to resume, then send again; its SHA-256 must match the saved checkpoint.
Unsubmitted draft uploads still pause on a session change. Image bytes are not stored
in browser recovery.

Upload operations carry a UUID, filename, total size, exact byte offset and a
canonical base64 chunk. The optional `uploadResume` hello capability enables
byte-identical chunk replay, including lost final acknowledgements. Private
manifests retain partial transfers across extension reloads for ten minutes;
replayed overlap must match before appending any remainder. `upload_cancel` removes
only that UUID's incomplete files and never deletes a completed upload. Read operations carry a workspace, own-upload or approved
export-folder path, offset
and, after the first chunk, an unchanged file-version token. A dashboard user can
explicitly approve the parent folder of a blocked file for that conversation; the
same export-root validation applies, and the UI retries the read after approval. Agents advertising
`largeFiles` accept files of any size and upload chunks up to 168 KiB. Older agents
remain limited to 20 MiB and 96 KiB upload chunks. Agents advertising `largeFileReads`
accept a read `length` up to 168 KiB; older agents use 96 KiB reads without the new
field. The dashboard reads at most two version-checked chunks concurrently and
reuses the first preview chunk for image loading. File envelopes use the 256 KiB
frame budget. Metadata/command frames retain their 32 KiB limit. At most 16 RPCs
globally and two ordinary file RPCs per runtime are pending, with a 15-second timeout and no automatic
replay. File-capable hosts advertising `x-starchoir-image-thumbnails: 1` can also handle
two thumbnail operations per runtime within that same global budget. Only the
authenticated image GET uses this operation, not dashboard `POST /api/files`.
`{kind:"thumbnail",path,digest?}` checks ordinary read scope, renders a bounded
WebP from the authorized descriptor, and rechecks the grant and file identity.
The response carries `mime`, the rendered bytes' SHA-256 as `version`, and
`data` unless the requested digest matches. Older hosts receive only ordinary reads. An authenticated control-authorized `GET /api/download` streams an allowed
file as an attachment through the same agent read checks and version token. It
keeps only bounded chunks in transit, stops on disconnect or a changed file, and
allows at most two streams per session and eight globally. `GET /api/playback`
uses the same permission and file checks, an allowlist of audio/video MIME types,
and single byte ranges for seeking. `GET /api/pdf` provides version-bound, scoped
PDF byte ranges for the page preview; the browser does not need to buffer the entire
file. These URLs are scoped to the live session and
are not public or permanent file links.

Resumable agents can receive authenticated multipart uploads in 4 MiB batches. For
remote agents the coordinator relays bounded WebSocket chunks; an agent on the
coordinator host can instead import a private staging file after proving access to
the coordinator's state directory. Same-host downloads read in bounded chunks using
the same path, grant and version checks. Temporary staging files are removed after
each batch. A failed or absent locality proof falls back to the agent relay.

Private upload storage is scoped by hashed conversation identity under the agent
state directory. Uploads have exclusive UUID filenames
and no public path until completion. The `export_folder` tool grants,
lists and revokes export roots for its invoking conversation as resolved
absolute native paths. Grants are stored in the agent's mode-0600
`file-exports-<sha256-of-session-id>.json`; reconnects/reloads preserve them, while
forks and new conversations have independent grants. The allowlist is checked on
every read; invalid configuration grants no exports.
Windows drive paths are translated on the agent, using `wslpath` on WSL. All reads
resolve links and require the target to stay inside the workspace, the upload
folder or an approved folder; private agent state outside the conversation's upload
folder is denied. Version
and inode checks detect changed files during a download. The coordinator does not
persist payloads. Browser previews are lazy, limited raster images or escaped text;
all downloads use an octet-stream Blob with a download attribute.

#### Structured data previews

CSV, TSV, JSON, JSONL, NDJSON, YAML and TOML previews use the same checked text reads as other
linked files. The browser previews the first 64 KiB; the download still provides
all bytes. CSV and TSV use comma and tab respectively, including quoted fields,
doubled quotes, embedded line breaks, empty values and a UTF-8 BOM. The table
shows up to 500 complete records, 50 data rows per page and 100 columns. A likely
header is pinned; toggle **First row is a header** to override detection. Tab to
the table and use the arrow keys to navigate, or Home/End within a row.

JSON formatting preserves original number and string tokens and highlights them
as text. Objects, arrays, YAML mappings and sequences, and TOML tables expand and collapse independently. Source retains comments and spelling; YAML aliases display as references. JSONL/NDJSON formats each nonblank line separately. An invalid document
or record shows source with a one-based error line and column. A byte-limited JSON
document shows source rather than a false syntax error; line-delimited formats
show only complete records. Source, formatted and side-by-side views never
interpret cell contents or JSON strings as HTML.

### Coordinator-managed reloads

`POST /api/reloads` accepts `{id, sessions}`: a request UUID and up to 1,000 exact
session IDs. It requires administrator control permission and same-origin checks.
The coordinator snapshots machine/runtime/conversation identity into SQLite and
returns `{jobs}`. Reusing a request ID with the same session set returns the same
jobs; changed scope or owner is rejected. Overlapping requests share an active
reload job for a session. Inventory includes bounded `reloads` metadata.

The coordinator dispatches the ordinary `reload` control only after a fresh,
connected inventory reports idle Pi with no queued messages, terminal UI or pending
question. It uses the native command ledger and sequence checks. Existing agents
with advanced controls can receive it. The extension rechecks readiness before
applying the reload, deferring again if work starts between dispatch and execution.

Jobs survive browser closure and coordinator restart. A waiting job can follow a
replacement runtime for the same conversation. Known busy/offline/expired
refusals wait for a fresh heartbeat after a one-minute cooldown on the same
runtime. Uncertain dispatches are held without replay; matching native receipts
can still resolve them. `invoked` means Pi received the reload request, not that
new extension code has connected.

The command ledger reserves its last 1,000 entries for commands outside deferred
maintenance. The hourly sweep removes terminal busy/offline/expired maintenance
attempts an hour after expiry once no reload job references them. Direct command
and operator-message receipts keep their normal retention.

`POST /api/reloads/cancel` accepts `{ids}` and cancels only waiting jobs. Already
sent jobs keep their real state. The queue is bounded to 1,000 active jobs and
10,000 retained jobs/batches; terminal records expire after 90 days. This is a
reload-only scheduler, not an offline queue for prompts or arbitrary commands.

### Scheduled wake-ups

`wakeup_request` lets a connected session suspend itself: `{id, dueAt, note?, end?}`
where `dueAt` is an absolute epoch-millisecond time between one minute and 366 days
ahead. `end` defaults to true, meaning the coordinator ends the idle Pi process and
relaunches the same conversation at `dueAt`. Sessions should only use this for waits
of several hours or more, or when the user explicitly asks for it: suspending ends
the session, and the user cannot interact with it until it wakes. `wakeup_cancel_request` accepts
`{ids?}` or `{all: true}` and only cancels wake-ups that have not woken anything yet.
Both require a coordinator that advertises `wakeups` in `registered`.

Jobs live in the coordinator's SQLite and survive browser closure, coordinator
restart and extension reload. The states, in order, are `ending` (awaiting the idle end),
`waiting` (dormant until `dueAt`), `resuming` (relaunch dispatched),
`delivering` (waking prompt in flight) and `done`; `cancelled` and `failed` are
also possible.
Only one `end` command is in flight per session, so several wake-ups can be
scheduled in one turn. A Pi that cannot be ended remotely falls back to prompting
the still-running session in place.

Resuming reuses the resume path: the coordinator relaunches locally when it runs on
the target machine, otherwise any connected client on that machine that advertises
`resumeSessions` acts as the launcher. When no launcher is reachable the job stays
`waiting` and records the reason; it fails after 30 days past `dueAt`. The delivered
prompt is the recorded `note`, or a default asking the session to continue what it
suspended. Inventory includes the non-terminal `wakeups`, and
`POST /api/wakeup-cancel` cancels them from the dashboard.

### Deferred browser settings

Model and thinking selectors remain editable during work, UI waits, pending native
messages and disconnection. The latest choice for each field is retained per
conversation in tab memory, for up to 20 conversations. A pending indicator
separates desired settings from the actual values shown in session details.

Dispatch requires fresh inventory, a unique controllable conversation runtime and
advanced controls. Model and thinking changes can dispatch during active work or
with native messages queued when the agent advertises `modelWhileBusy` and
`thinkingWhileBusy`, respectively. Agents without the corresponding flag retain
the idle/queue requirement.
Model changes precede thinking changes; thinking waits for the selected model
identity to be reported, not merely an invocation acknowledgement. Pi may clamp
the requested thinking level to model capabilities. Changes affect subsequent
model requests, not a response already streaming.

Known busy/offline rejections wait for newer inventory before retrying. Unknown
outcomes are held for explicit confirmation; later edits do not cause automatic
replay. Pending settings also hold this tab's queued messages for that conversation.
Selection changes and a unique runtime replacement preserve choices; logout or
page refresh clears them. Keep the dashboard open until settings apply.

### Conversation caching

`GET /api/content?session=` provides a weak ETag for the authenticated content
representation. An exact matching `If-None-Match` returns HTTP 304 with no body;
authentication, Host and origin checks apply before validation. Persisted offline
history has a stable representation while its rows are unchanged. `Cache-Control:
no-store` remains in force: this is an explicitly managed tab-memory cache, not
browser disk caching.

The dashboard retains at most 20 snapshots/8 MiB with least-recently-used eviction.
Switching restores a compatible snapshot immediately, skips an immediate request
if it is less than five seconds old, and revalidates in the background. Capture
generation or sharing-mode changes invalidate snapshots; logout clears them.
Inventory, questions, tasks and control eligibility are not cached. Old content
snapshots do not establish current Pi liveness.

### Session mentions

Type `@` at the start of the composer or after whitespace to search the same
session inventory and workspace as Jump to session (Cmd/Ctrl+K). The prefix does
not match `@` inside email addresses or words and does not change file links.
Use arrow keys to browse, Enter or Tab to insert, and Escape to dismiss. The
inserted title is an atomic pill: Backspace or Delete removes the complete
mention, and copying it includes the stable address.

The draft, outbox, transcript, and agent receive ordinary Markdown such as
`[Build review](starchoir-session:11111111-2222-4333-8444-555555555555/claude:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee)`.
The destination has two parts: the machine ID, then the URI-encoded local session
ID (literal colons are allowed). Agents can decode these for `machine` and
`localId` in peer tools. The dashboard resolves the address against the visible
inventory when opened, so a reconnect with a new runtime doesn't break it. A
mention does not send anything to the referenced session or grant access to it.

### Session topic search

`POST /api/search {query,machine?}` requires view permission and the same-origin
checks above. Query text is 1-160 characters after trimming; optional machine scope
is a UUID. Unknown keys are rejected. Search queries stay in JSON request bodies,
not URLs or audit records.

The response is `{matches,hasMore,partial?,coverage?}`, with at most 50 newest matching conversations.
Each match contains `{session,at,source,excerpt}`. Search uses case-insensitive,
literal space-separated terms across session metadata and individual shared message,
tool or activity entries. It scans bounded shared data, including retained offline
display history. Connected agents may resolve previews for at most 100 recently
shared tool IDs from their live capture or current in-memory session branch.
Private Pi files and media are not inspected; searches do not invoke a model.
Reloaded runtimes are grouped by machine/local session ID, preferring a controllable
runtime. Matching entries are ranked by their work timestamps, not heartbeats;
metadata-only matches use recent shared activity or, if absent, last contact.
Excerpts are plain text, bounded to 240 characters plus ellipsis markers.

Incomplete coverage retains `partial:true` for older dashboards. The optional
`coverage` counts distinguish offline conversations whose tool output was not
retained (`offline`), unavailable live lookups (`unavailable`), live lookups with
unresolved tool IDs (`incomplete`), and live conversations beyond the bounded
fanout (`omitted`). Offline retention gaps do not mean the search request failed.
Live lookups allow ten seconds, coalesce identical requests, and release their
bounded relay slots when all requesting HTTP clients cancel. At most 64 distinct
lookups run globally, four per session, with at most 16 subscribers per lookup.

### Remote questions

The compatible `ask_user_question` TUI extension emits an opt-in event carrying the
current question, options and previews. When live content sharing is enabled, the
agent forwards this through its authenticated WebSocket. The coordinator holds one
active question per connected session in memory, clears it on answer, local dialog
completion or disconnect, and accepts browser answers only for the matching active
request on a controllable session. On reconnect the agent republishes a still-open
question. No answers are queued or replayed, and questions are not persisted to the
command ledger. The question tool validates indices against its original options and
closes the original terminal dialog when a remote answer is accepted. Generic Pi UI
prompts remain terminal-only.

### Session tasks

With live content sharing enabled, the agent sends a bounded snapshot of the current
branch's `todo` tool state on connection and after successful `todo` calls. Only task
ID, subject, status, short active label and dependency IDs are sent; descriptions,
metadata and deleted tasks stay local. The coordinator holds the snapshot in memory
for the authenticated inventory and clears it on disconnect. It is not a task
archive and is not available when content sharing is disabled.

## Browser steering outbox and slow connections

The browser keeps up to twenty unsent steering messages in tab memory. An offline
session or unavailable coordinator does not disable local steering submission.
Messages may be edited or removed until dispatch starts. They are not written to
browser storage or coordinator SQLite; closing/reloading the tab or logging out
clears them. Prompt and follow-up modes still require a live session.

On fresh inventory, the browser automatically delivers queued steering in order.
It targets the original runtime when controllable, or the unique controllable
runtime for the same machine and Pi conversation ID. Multiple possible resumed
runtimes pause delivery rather than guess a target. Other conversations are not
blocked by one conversation's held messages.

Dispatch locks that message against editing. Accepted/invoked acknowledgments
remove it from the outbox. A confirmed offline rejection remains queued under a
new command ID for a fresh inventory/reconnect attempt. Any unconfirmed delivery
is held without automatic resend, and later steering for that conversation waits.
A matching accepted/invoked audit record resolves a lost response; otherwise the
user must inspect Pi before dismissing it. The coordinator never queues commands
for offline agents, and command TTL/deduplication remain unchanged.

Inventory and selected-content requests poll independently with one in-flight
request per poller. These reads abort after 45 seconds without transfer progress,
not after a fixed total duration. The dashboard marks coordinator contact stale
after thirty seconds without successful inventory. Inventory responses carry a
semantic ETag; unchanged polls return 304 with a fresh server time. Clients can
request deltas against a recent ETag; a missing base falls back to a full response.
Delta version 2 patches individual summary fields, command records and activity rows.
Subagent receipt timestamps alone do not invalidate its ETag: successful inventory
responses confirm live metadata at the returned server time, while stale/unavailable
transitions still update immediately. The expanded subagent panel refreshes its own
details while open; closed panels make no detail requests. Version 1 clients retain
their original receipt-timestamp behavior.
Online heartbeat timestamps are refreshed at least once per minute, while state,
delivery and content-revision changes invalidate the tag immediately.
Hidden tabs poll less often, and failed polls back off until connectivity returns.
The browser's optional reduced-data setting pauses background conversation downloads
and checks linked sessions less often; the selected conversation still refreshes.
Versioned frontend assets use precompressed Brotli or gzip and private immutable caching.
Large JSON responses negotiate Brotli or gzip; compression runs on bounded libuv worker
threads instead of blocking the coordinator event loop. Offline
history metadata is cached by lineage and invalidated when its persisted revision
changes, so inventory polls do not repeatedly parse the same history. Background
inventory and content reads have a separate bounded rate budget from login and control
requests, so normal polling cannot exhaust the control budget. Agent liveness and
server authorization still gate dispatch; cached browser state cannot force an
offline command through.

## Controls, acknowledgment and failure recovery

Controls: `prompt`, `steer`, `follow_up` each have text; `abort`, `compact` and
`reload` have no payload; `model` has a provider and model ID; `rename` has a name;
`thinking` has a level (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`).
The coordinator dispatches model selection, renaming, compaction and reload only
to agents that advertised `advancedControls` during authentication. Other connected
agents retain prompt, steer, follow-up and abort; unsupported requests are rejected
without being sent to them. Model selection checks configured credentials on the
agent. Thinking controls additionally require `thinkingControls`, so an agent
without that capability never receives an unsupported command. Pi clamps thinking
to the current model's capabilities; the heartbeat reports the effective level,
not the requested level. Thinking uses Pi's public setter and can apply during
work or while messages are queued. Model, compaction and reload controls require
an idle session with no pending messages. Reload is dispatched through a
registered Pi command with a one-shot guard so only an authenticated, ledgered
request can trigger `ctx.reload()`; it starts a fresh runtime. Normal prompt rejects if Pi is busy. Steer uses `deliverAs: steer`; follow-up uses
`deliverAs: followUp`; both trigger immediately if idle. Expansion of slash
commands, skills and templates is explicitly false. Abort calls `ctx.abort()` and
does not undo tool effects or promise clearing queued inputs.

A prompt rejects with `rejected_busy` during compaction, before calling Pi's
message API. Agents that advertise `x-starchoir-compaction-hold` accept steer and
follow-up during compaction instead. Pi can queue input into an active run.
Outside a run the extension holds input in arrival order. It always holds peer
messages through compaction, including automatic compaction inside a run. The
session reports pending input. Before a held command expires, the coordinator
asks the agent's ledger. A reservation without an outcome extends the deadline,
keeping the command `accepted` while the connected runtime holds it. Disconnect
changes outstanding commands to `uncertain`. A late result can still settle them.

### Peer recovery after a Pi restart

For peer messages the Pi extension saves the frame and reservation in one local
SQLite transaction. An agent advertising `x-starchoir-peer-recovery` can resume
these holds after a restart. On authenticated registration the coordinator sends
`resume_peers` batches of up to 20 unresolved peer routes for the same machine
and local conversation, oldest first. Each reference names the original runtime,
command ID and sequence. The coordinator never resends the text. The agent checks
the stored frame, its hash and recipient, then atomically marks the start of the
handoff before calling Pi. Only an unstarted hold can run. The agent returns
outcomes in a matching `receipt_response`. A missing frame or an interrupted
handoff without a known result does not authorize another call. Confirmed outcomes
remove the saved frame. Recovery requires the original agent state and a retained
coordinator route. It does not cover messages that never reached the local ledger.

### Dispatch and receipts

Native harness hosts queue follow-ups behind compaction and reject steering
with `rejected_busy` until it ends. They do not advertise Pi's peer recovery.
Agents without the hold capability reject all three input kinds. Remote
compaction marks its guard before Pi's preparation starts, including the built-in
`/compact` command. The coordinator also holds prompt dispatch, and all message
dispatch to agents without the capability, while that compact request is in
flight. Once dispatch is no longer `accepted`, the first non-compacting state
after active compaction releases the guard. Pi may resume work directly without reporting idle. The browser retains
accepted messages as Sending until `invoked`, then displays busy native messages
as In Pi. Known busy/offline rejections get fresh command IDs after newer inventory;
their FIFO position survives browser reloads. Uncertain messages are never retried
automatically.

The coordinator checks the exact serialized agent frame's UTF-8 byte length before
committing command metadata and writing to the live socket. An oversized frame
returns HTTP 413, rolling back the acceptance record and sequence allocation
like other pre-acceptance input validation; it never dispatches or disconnects the
agent. Each runtime sequence increases durably. Offline/stale targets produce a durable
`rejected_offline` record, never a queue. Within the freshness window a duplicate
browser request returns its original row; conflicting reuse of the same ID rejects.
After transport failure the UI must inspect history, not generate automatic retries.

The agent's SQLite transaction records command hash + intent and advances its
sequence high-water mark before invoking Pi. It stores fixed outcomes afterwards.
Duplicate frames return the stored original outcome; unfinished intent returns
`uncertain`. Eviction keeps the latest 1000 rows per runtime plus unresolved
local peer holds. The high-water mark
continues rejecting any unseen older/equal sequence. Unseen expired commands reject,
even after ledger retirement. Out-of-order new commands below the high-water mark
are intentionally rejected rather than risk replay. Frames live at most 30 seconds
with a five-second future clock tolerance; keep hosts' clocks synchronized.

Ordinary results require the same live machine, runtime, session, sequence and
an existing command. Duplicate identical terminal results are harmless; conflicting
or unsolicited results terminate the connection. Accepted commands become uncertain
on disconnect, timeout or server restart. An original matching agent result can
resolve uncertainty. No command is automatically resent on reconnect or restart.

`accepted` = coordinator persisted dispatch intent, not agent acceptance.
`invoked` = public Pi API called, not task completion or confirmed queue insertion.
Model selection and compaction may finish asynchronously; an invocation result does
not confirm their success. Other outcomes are busy, unavailable model, scope,
expiry or replay rejection, or uncertain. No exactly-once effect guarantee is
possible across ledger/Pi or coordinator/socket boundaries. An extension persistence
error closes the connection rather than running without protection.

## Structured peer messages and display channels

An agent advertises `hello.messageChannels=true` when it can retain structured
peer messages. Coordinator peer sends require that capability on the recipient;
legacy recipients return `rejected_unsupported` without delivery. Browser controls
cannot supply peer identity. The coordinator builds the command's optional `peer`
envelope from authenticated sessions: message ID, thread ID, optional reply ID,
and exact sender/recipient machine, runtime and conversation identities.

The extension stores peer input as a `starchoir-peer` custom message, including
routing details, and does not identify it as human input. The model-facing text
identifies the peer and the addressed reply action, without granting authority.
Pi versions affected by upstream #5581 require an additional idle user-role wake
to run normal prompt preparation; a shared reservation coalesces these wakes with
intercom and subagent wakes. Busy sessions receive the custom message directly
through steering or follow-up. API invocation still does not prove completion.

`remote_reply({replyTo,text})` uses the received message ID. A bounded `peer_routes`
table, written atomically with accepted command intent, selects the original
sender. Only the exact original recipient session may reply. If the original sender
is offline, a reply can reach the uniquely connected session with the same enrolled
machine and local conversation ID. Multiple candidates fail closed. Existing opt-in,
expiry, rate, deduplication and uncertainty rules apply; replies are never resent
automatically. Routing rows retain the sender's machine, runtime and local ID in
the session key even after the session record is pruned. They contain no message
bodies and expire with their command records after 90 days.

Message previews can carry `role: custom` and bounded `provenance` (source, origin,
relationship, sender, reply/thread IDs and trust). Capture and history recognize
coordinator peer messages and allowlisted intercom/subagent custom-message types.
Unknown custom messages and raw details are not forwarded. Cross-machine intercom
relays are marked unverified. These labels describe provenance within the trusted
extension boundary; they are not authorization grants. Native user-role messages
can also originate in extensions, so their human authorship is unspecified.
Metadata survives history paging and the existing bounded offline display tail;
this does not create a complete communication archive.

The dashboard provides All, Conversation, Coordination, Alerts and Reply requests
views, plus relationship and structured thread filters. Counts and filters cover
loaded entries only, including explicitly loaded history. Reply requests are not
a live pending queue. Unknown-origin user messages are labelled Input, not You.
Channel selection does not change delivery priority or model context. Alert views
do not acknowledge events, interrupt work or introduce automatic alert handling.

Deploy the matching coordinator before loading this extension: strict older
coordinators reject the message-channel capability field. Roll back coordinator
and extension builds together. The additive routing table needs no destructive
migration; old builds can ignore it. Older preview readers may not display tails
containing custom rows; original Pi session history remains available.

### Native messaging adapters

For opted-in native hosts, `messageChannels` covers authenticated `follow_up`
commands only. The host checks the envelope against its enrolled machine, live
runtime, conversation, session key and command ID inside the receipt ledger.
It reserves idle state before starting the native turn. The live display row is
custom with peer provenance. ACP, app-server and Claude stream-json have user-role text inputs;
the bridge labels that input as peer data and includes the reply ID. Resume
history text alone does not authenticate a sender. No prompt is reissued on
reconnect, resume, busy rejection or uncertain acceptance.

The four Starchoir tools use `AgentClient.peer`; there is no alternate admin or
cross-workspace route. Local Intercom uses the independent, scoped Unix broker
and exact endpoint epochs. Its socket receipts, native invocation receipts
and Starchoir command status are distinct. See [messages between sessions](threads.md#messages-between-sessions).

## Storage and limits

SQLite uses WAL, FULL synchronous writes and a 5s busy timeout. Concurrent first-time
agent ledger creation tolerates only EEXIST and then validates file security normally.
Ledger initialization configures busy handling before WAL/schema work and retries
only SQLite BUSY/LOCKED errors within a shared five-second startup budget. Files 0600, parent
0700; symlink/non-owned/insecure state targets are rejected. Coordinator command
rows are the durable metadata audit: principal, target IDs, kind, content hash and
length, creation/expiry, sequence and current acceptance/outcome. They are not an
append-only history of every intermediate transition. Invalid/unauthenticated HTTP
requests are denied without persisting bodies; no raw error objects are logged.

- Offline inventory: 30 days, with no record-count admission limit. Retained history
  does not consume live connection slots or block registration. Inventory and search
  include all retained records; peer discovery queries only connected runtimes.
  Machines: max 100 until local cleanup.
- Activity: memory-only, max 100 per connected runtime, discarded after disconnect.
- Content display tail: last 30 entries per conversation lineage on disk (128 KiB,
  100 lineages); media previews: memory-only, cleared on disconnect.
- Commands/audit: 90 days, max 100,000 records; reject new commands at capacity.
- Enrollment tokens: max 100 live entries; cookies: max 128 sessions.
- HTTP: 600 requests/minute globally, max 256 connections, 10s body/header timeouts.
- WS: max 200 sockets, max 600 incoming frames/minute/socket; outbound buffering
  above 64 KiB terminates the connection. Very active sessions may hit the frame
  rate limit and require local reconnect; no unbounded content buffering.
- Agent ledger: the latest 1000 commands per runtime plus unresolved peer holds.
  Retired runtimes without holds age out after 30 days without commands. Runtime
  UUIDs must never be reused.

Capacity checks fail closed; deleting live ledgers to bypass limits is unsafe.
Pruning runs once a minute and deletes rows, not necessarily forensic remnants in
SQLite free pages/backups. File size can reflect historical high-water allocation.
Use encrypted disks and controlled backups for metadata confidentiality.

## Context window controls

The meter uses `summary.context`, including when a different window has been
requested. `summary.contextSettings` carries choices separately. The client
sends them only after its `x-starchoir-context-settings: 1` handshake is acknowledged
by `registered.contextSettings`. Older agents and coordinators keep the usage meter.

| Harness | Conversation control | Source and scope |
| --- | --- | --- |
| Pi | Switch model, including provider variants with different capacities | Pi's `docs/models.md` and `docs/extensions.md`: `modelRegistry.getAvailable()`, `pi.setModel`, `ctx.getContextUsage()`. The meter offers up to 24 same-provider alternatives with a different declared `contextWindow`. The model picker remains available for the full catalog. No numeric window setter. |
| Codex | Stage a raw budget for the next exact resume; use default to remove the override | CLI `debug models` supplies `context_window` and `max_context_window`. Offer both presets only for visible `model/list` entries on the `openai` provider with distinct valid limits. The model list itself has no window fields. |
| Antigravity (agy) | Read the ACP window; use the existing model selector for model changes | In agy 1.5.16, an isolated Gemini API-key ACP session advertised `model`, `thought_level` and `mode` selects in `session/new.configOptions`. `usage_update.size` is a measurement, not a `session/set_config_option` key. |

`context_budget` carries the exact Codex model key and either an advertised
preset or `null` (reset). The host stores the preference by thread ID in its
private ledger. On cold resume it checks `thread/read` without turns, the
saved model, provider, cwd and current catalog before sending
`thread/resume.config.model_context_window`. A regular model change clears a
staged preference. With an override already submitted, reset and resume before
switching models. Reset omits the key and lets Codex resolve its own defaults.

Codex 0.170.0 also accepts config on `thread/start`, but its live
`thread/settings/update` and `turn/start` have no window field. Rejoining a
loaded thread with `thread/resume` can acknowledge an override without applying
it. Staging never restarts the bridge or starts a turn. A real
`tokenUsage.modelContextWindow` in `thread/tokenUsage/updated` can be lower
than the raw budget. The last reported reading is retained for the exact thread.

Output limits (`maxTokens` in Pi) and compaction thresholds (`reserveTokens`
in Pi, `model_auto_compact_token_limit` in Codex) serve different purposes.
These controls do not edit global settings, compact history, or resend messages.

## Conversation approval modes

`summary.approvalModes` reports the current policy and selectable IDs after the
`x-starchoir-approval-modes: 1` handshake. `approval_mode` targets the displayed
runtime through the command ledger. Codex requires idle. Updated agy bridges
accept a selection during work or an open permission dialog. They try ACP,
confirm against its returned mode catalog, and retry the latest unconfirmed
selection when the turn ends before draining queued input. `pending` is the
requested policy, not the confirmed `current`. A dialog already on screen
still needs its original answer. The local bridge saves an
explicit choice under the enrollment, harness and native conversation ID.
Exact resume rechecks native settings before the bridge admits work. No
preference is copied to a handoff or new conversation.

| Harness | What the composer can change |
| --- | --- |
| Antigravity | Uses the session's ACP `mode` select. Default asks according to native rules; Accept edits permits workspace edits without asking; Plan plans before execution. Auto, only when advertised, accepts workspace edits and reviews commands that would leave the sandbox. Review can still ask. Starchoir selects Auto when available unless there is an explicit conversation preference. |
| Claude | New conversations request native Auto when available. `x-starchoir-claude-busy-modes: 1` allows verified mode changes on that runtime during work and handoff. Launch-only bypass can be pending for exact resume. In captures negotiating `permissionReceipts`, a custom audit row carries the native request, tool use, decision and reason; `approvalToolId` identifies the tool row when known. |
| Codex | On-request/User is the default. Untrusted/User asks about commands outside the trusted set. On-request/Auto-review routes escalation decisions to a Codex reviewer that may approve without a human. Never/User returns failures for actions needing approval; operations permitted in the read-only sandbox can still run. The bridge does not change the sandbox or network policy. |
| Pi | The session, extension and RPC interfaces in the pinned 0.99.2 SDK and installed 1.6.0 CLI have no native approval-mode setter. Extension questions and credential dialogs are not typed tool-permission requests. No picker or automatic dialog answer. |

In agy 1.5.17 an isolated API-key session offered Default, Accept edits and
Plan. The updated picker uses the installed session's unique ACP select IDs
and names (ID fallback), including modes unknown to Starchoir. `session/set_config_option` returned the selected `mode.currentValue`.
`--dangerously-skip-permissions` is a native startup bypass: ACP reported the
same modes/current value with that flag. New Starchoir-launched agy conversations,
including new handoff destinations, start with the flag enabled. It applies to
native tool permissions; Starchoir does not answer human questions or credential
prompts automatically. **Session details > Skip tool approvals** stages this
launch flag separately from the mode picker. Confirm
the exact machine and native ID. On bridges supporting reload, the coordinator
queues one idle reload of that runtime. Otherwise, after the original process
has safely exited, resume that exact session with the updated bridge.

`POST /api/agy-launch-policy` is an admin action with `{session, machine,
localId, enabled, reloadWhenIdle}`. Only a connected matching agy row can opt
in; disabling is also possible after a failed restart. The coordinator records
the desired setting, even for a bridge predating this feature. On first
registration of a new agy conversation the bridge reports `x-starchoir-agy-new-session: 1`
and its running flag. The coordinator saves that default under the machine and
native conversation ID. Reconnects do not overwrite a staged choice. Existing
conversations without a saved opt-in resume with the flag off. Only exact
resumes query the enrolled coordinator using a signed
read for that machine and native ID. Missing, unavailable, or invalid policy
responses launch without the flag. `--sandbox` remains in both launch paths.
Inventory's `agySkip.requested` describes the next exact start, and `running`
is the updated bridge's report of its launch argv after ACP startup. An old or
offline bridge cannot confirm it. To reverse, disable and check the replacement
runtime reports `running: false`. A queued reload receipt alone is not proof.

**Starchoir: auto-approve tool requests** is a separate live bridge policy over
native Default. It selects only a unique ACP `allow_once` for a tool on the
active session, including writes and commands, and emits a Starchoir receipt in
shared content. It does not select `allow_always`, answer a pending dialog,
or change file or peer grants. Old bridge dialogs do not retain enough typed
ACP information for the coordinator to safely do this on their behalf. A manual `allow_always` choice in a tool prompt saves the
native tool rule; changing modes does not remove that rule.

Agy 1.5.17 negotiates native `ask_question` separately. A disposable ACP
session with empty client capabilities emitted a numbered question as assistant
text and returned `end_turn`. With `clientCapabilities.elicitation.form: {}` it
instead sent an `elicitation/create` request on the open turn. Its `oneOf`
strings and `items.anyOf` arrays carry opaque choice IDs; `qN_other` accepts a
write-in. A tool permission, even an explicit `allow_once` for `ask_question`,
contains none of these answers. A completed tool row alone is not an answer
receipt.

With content sharing on, the updated bridge publishes supported forms to the
matching dashboard runtime. Submit or decline in that form. The host replies
to the original JSON-RPC ID once; it never constructs a prompt from the answer.
A dashboard disconnect leaves the form unanswered. On reconnect the same live
request can be answered unless delivery was already attempted. Abort ends the
turn; native withdrawal, tool termination and turn termination retire stale
forms. No Starchoir question timer chooses a default. Unsupported input (including
credential flows) gets a notice with an abort path, not a substitute answer.
The form UI is for nonsecret text only. It requires an updated coordinator and
host and cannot retrofit a form onto an existing chat-fallback turn.

Codex app-server 0.170.0 supports the experimental `thread/settings/update`.
The picker requires the method and respects `allowedApprovalPolicies` from
`configRequirements/read`. An empty update reply is not confirmation: Starchoir
waits for the exact thread's `thread/settings/updated` policy, reviewer, cwd
and read-only sandbox. `thread/resume` returns those settings on exact resume.
No turn or global config write is required to apply a policy.

**Starchoir: always allow checked Starchoir reads** is an opt-in bridge policy over
Antigravity's native Default mode. During a connected, content-sharing turn,
Starchoir can select the single `allow_once` for its own [handoff transcript queries](#handoff-transcript-queries),
`remote_sessions` or `remote_message_status` MCP request. The tools' ordinary
archive, visibility and ownership checks still run. The conversation receives
a Starchoir approval receipt naming the tool, without its arguments. Unrecognized
requests follow the ordinary permission flow. This setting never answers a
question, approves a shell command, exports a folder, sends a message or
creates a persistent rule. Codex sandbox escape requests have no such scoped
read guarantee.

### Coordinator-owned harness switching

`inventory.harnessSwitches` advertises seamless switching. An administrator adds
`seamless: true` to a same-machine `/api/launch` handoff. The source must be
live and advertise advanced controls and `lifecycle.end`. The launch transaction
records the logical conversation (the first source address), exact source address,
workspace, cwd and single-use archive and end command IDs. Each subsequent switch
from the confirmed destination keeps the logical address. Other launch requests
continue to use the separate linked-conversation protocol.

Only a fresh registration matching machine, harness, launch ID and cwd can bind
the destination runtime. A reconnect may use the same address; a replacement
runtime sharing a local ID cannot take its place. Files, permissions, questions,
history and normal controls still use physical addresses. The logical address
is for display and composer continuity, never a file or command routing alias.

During switching, `POST /api/switch-input` accepts `{handoff, id, text}`. SQLite
orders new rows by insertion; a duplicate UUID with the same handoff and text
returns its receipt, conflicting reuse returns 409. The cap is 100 inputs per
switch, 1000 retained bodies across switches. Inputs are prompts for new turns,
not source steers, upload operations or approval answers. Existing local queued
work is not transferred. Stale direct sends to a participating runtime reject.

The coordinator waits for the source and destination to be idle and for the
exact destination's `source_archive` command to return `invoked`. It then sends
one queued prompt at a time through the ordinary runtime ledger, waiting for
invocation and destination idle readiness before the next prompt. With no prompts
left, the destination can continue working. Before requesting retirement the
coordinator requires the bound destination online and the exact source online
and idle, checking scope, pending work, command uncertainty and approvals.
Inventory reports the unconfirmed input count separately from the retirement
blocker. The exact source receives one guarded `end`; `complete` requires its
invocation receipt and disconnection. No host process is killed by the coordinator.

Registration timeout, scope mismatch, unsupported archive, rejection and
uncertain attempts leave recoverable state. `POST /api/switch-inputs` with
`{id: handoff}` inspects the FIFO; `/api/switch-stop` with the same body stops
further dispatch. Neither cancels a command already attempted. After restart
only never-attempted rows can dispatch. An attempted row without a confirmed
receipt holds later work; inspect the host before reusing text. An archive
receipt confirms pointer invocation, not model comprehension or task completion.
