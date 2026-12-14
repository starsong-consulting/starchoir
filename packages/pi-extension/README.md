# @starsong/starchoir-agent

The Starchoir agent connects Pi sessions to a [Starchoir](https://github.com/starsong-consulting/starchoir)
coordinator, and ships the native host that launches and bridges Claude Code,
Codex, Gemini CLI, Mistral Vibe and Antigravity sessions on this machine.

## Installation

Outbound remote controls for existing Earendil Pi TUI processes. Pi 1.x compatibility is assumed; individual features depend on the available runtime capabilities.
Requires Node 24+. Starts or resumes Pi sessions only when a coordinator administrator asks (turn off with `STARCHOIR_LAUNCH_SESSIONS=off`).

Install the package with Pi and `/reload` each running TUI:

```sh
pi install npm:@starsong/starchoir-agent
```

From a repository checkout, build (`npm ci && npm run build`) and install the
local package with `pi install /path/to/starchoir/packages/pi-extension` instead.

The Pi entry point is `dist/index.ts`: compiled JavaScript loaded through Pi's
TypeScript loader so `/reload` reads a fresh factory without Node's persistent
ESM import cache. For an explicit extension-file configuration, select this file.
`dist/index.js` remains the ESM import path for the supported helper API.

## Enroll a machine

Enroll once from a **separate terminal**, outside an agent session. Existing
machines keep their keys. Choose one of these methods:

- **Dashboard approval:** Install the CLI with `npm install -g @starsong/starchoir-agent`.
  In **Settings > Machines > Starchoir Voice**, copy the pairing command and run it
  on the computer you want to add. Check the addresses and compare the code in
  the terminal with the dashboard before approving. Only pair with a coordinator
  you trust to run commands as your user. Run `starchoir-voice status` to check
  the enrollment and `starchoir-voice start` to run the launcher in the foreground.
  See [Voice pairing](https://starchoir.com/docs/machines#pair-a-local-computer-with-starchoir-voice).
- **One-time token:** Use the token file from the coordinator:

```sh
npx -p @starsong/starchoir-agent starchoir-enroll https://coordinator.example.ts.net /protected/enrollment-token 'laptop'
```

For a repository checkout use `node packages/pi-extension/dist/enroll.js` instead.
If Pi runs on the coordinator host and the operator has explicitly configured
`STARCHOIR_LOCAL_AGENT_ORIGIN=http://127.0.0.1:8787`, use that origin for enrollment
instead of HTTPS. It is saved for agent connections only; the browser must still
use the public origin. Match the actual configured port. This is disabled by
default and is not for agents on other hosts. See the repository's
[local agent setup](https://starchoir.com/docs/remote-access#agents-on-the-coordinator-host).
The token is read from a mode-0600 file whose parent directory is mode 0700.
Configuration and Ed25519 key are stored under `~/.local/state/starchoir-agent/` (0700),
`machine.json` (0600). `STARCHOIR_AGENT_DIR` overrides this directory. Never put it
inside a project or Pi session. Delete the consumed enrollment token file.

`/starchoir status`, `/starchoir disconnect`, `/starchoir connect` and
`/starchoir reconnect` contain no secrets. Use `connect` to start a disconnected
extension or recover after a denied connection; use `reconnect` to close the current
connection and retry immediately, including while already connected or retrying.
Both preserve runtime identity and the durable command ledger. A new extension build
still requires `/reload` to load its code. An offline session cannot receive a
reconnect command from the dashboard: run it in the original TUI.
Runtime identity changes on reload/new/resume/fork. Network reconnect preserves it.
Non-TUI modes remain disabled unless a trusted host explicitly enables managed RPC as described below.

Full cwd, machine identifier, session name and creation time, current model, up to
80 available model IDs and normalized lifecycle activity
are disclosed to the coordinator by default. Coordinator-launched processes also
report their launch request ID for the first conversation, allowing the dashboard
to open it automatically. Forks and new conversations do not inherit that marker.

**Live content sharing is on by default.** Connected sessions stream user and
assistant text, allowlisted coordinator/intercom/subagent custom messages, and
compact tool activity to the coordinator. Tool arguments, output, details and image
previews are requested when an authenticated viewer opens a tool or explicitly
searches its contents. Legacy agents stream bounded tool previews until reloaded.
Model thinking/reasoning, signatures, provider metadata and non-image media are
excluded. The first frame contains up to six recent rows in chronological order,
within a 20 KiB batch budget, so the latest state does not wait behind older
history. Older coordinators receive the latest row first. Earlier messages load
on demand from that snapshot's boundary; live updates take priority over queued
history. Unselected old tool payloads are not serialized during initial loading.

Consecutive tool calls occupy one display slot. A session retains at most 100
conversation/group slots, 500 tool metadata rows and 1 MiB of content; the global
content budget is 8 MiB. Requested tool details have separate bounds of 1 MiB per
session and 4 MiB globally. Raster previews (PNG/JPEG/WebP/GIF, never SVG) are
requested with the tool, at most one per row and 256 KiB per frame, and stay in
memory only. The SQLite offline tail retains 30 conversation/group slots within 128 KiB and up
to 128 KiB of requested or legacy tool details per lineage, across 100 lineages.
Capture does not write content to audit records, logs or Pi session files; delivered
peer messages are persisted by Pi as part of the conversation. Disable it for a machine with `STARCHOIR_CONTENT=off` before
loading the extension, or stop it immediately with `/starchoir disconnect`. Prompt
content still goes to the original Pi session and its model provider as usual.
Remote input disables slash-command/template expansion.

Dashboard controls can select an authenticated model, rename the current session,
compact context while idle, or reload extensions while idle. A remote reload restarts
extension state and replaces this runtime; it cannot load new code into a disconnected
session. Invocation acknowledgment is **not task completion**. Model selection and
compaction can finish asynchronously, so check the Pi session for the final result. The durable pre-invocation ledger
prevents blind duplicate execution; uncertain commands require inspection in the
original TUI. Never delete the ledger while a process using it is alive.

Running tool details offer cancellation when the Pi runtime supports preserving its
native message queue. Cancellation stops all tools in the current turn, then
continues with queued steering and follow-ups. Changes already made remain. The
ordinary Abort control retains its existing behavior.

For Pi 1.x bundles with the supported abort-handler shape, install queue-preserving
cancellation before starting Pi:

```sh
node scripts/patch-pi-cancel.mjs /absolute/path/to/node_modules/@earendil-works/pi-coding-agent
```

The installer checks the package major version and exact abort-handler shape, and retains
the original bundle as an adjacent backup. Existing processes keep their current runtime; newly started or
resumed processes advertise the feature. Unsupported builds are left unchanged.

## Cross-machine messaging

The coordinator administrator must opt both machines in. Connected extensions
provide `remote_sessions`, `remote_message`, `remote_reply` and `remote_message_status` tools;
no administrator credential is needed. These do not launch sessions, browse
transcripts or grant file access. Send only nonsecret tasks.

Other extensions can import the supported facade:

```ts
import { coordinatorPeers } from '@starsong/starchoir-agent/dist/index.js';
const peers = coordinatorPeers(pi);
const listing = await peers.sessions();
if (listing.kind === 'sessions' && listing.entries.length) {
  const target = listing.entries[0];
  const receipt = await peers.send({
    machine: target.machine, localId: target.localId,
    text: 'Please inspect the approved task and report nonsecret findings.',
  });
  if (receipt.kind === 'message') await peers.status(receipt.id);
}
```

Discovery is live-only, paged (40 entries/24 KiB), without workspace paths.
Messages are at most 8 KiB, addressed to a conversation (machine + localId, valid across reloads) and stamped
with authenticated sender attribution. Mode defaults to `follow_up`; `steer` is
available for corrections. Accepted is not invocation; invocation is
not task completion. Uncertain sends retain their message ID: check `.status(id)`
instead of blindly retrying or generating another ID. Reusing an ID for different
content is rejected. Never send credentials, private keys or other secrets.

Recipients must support structured message channels. Peer input retains its sender
and thread metadata in a custom session message; it is not identified as human
input. Use `remote_reply({replyTo: receivedMessageId, text: '...'})` or
`peers.reply({replyTo: receivedMessageId, text: '...'})` to reply to its original
sender. Replies stay bound to the original runtimes and never guess a replacement
session. The ID returned by a send/reply is for checking that operation's status;
the received message ID is the address used for a reply.

The local public event-bus RPC is `starchoir:peers:v1:request`, with envelope
`{ version: 1, requestId, operation }`. Replies use
`starchoir:peers:v1:reply:<requestId>`. Prefer the facade over raw event handling.

## OpenClaw

The `claw` tool provides `ask`, `notify` and `status` over the same peer protocol.
Configure the enrolled Claw identity in a mode-0600 `claw.json` beside `machine.json`:

```json
{ "machine": "<Claw machine UUID>", "localId": "<Claw conversation UUID>" }
```

`ask` delivers the answer asynchronously; `notify` requests no automatic reply.
See the [OpenClaw plugin setup](../openclaw-extension/README.md).

## Host-managed RPC sessions

A trusted process host can set `STARCHOIR_MANAGED_RPC=1` and load this extension in its retained Pi RPC processes. It must register an event-bus handler before accepting input:

```ts
pi.events.emit('starchoir:managed-rpc-host', {
  input(command) {
    // Authenticate scope, preserve command.peer attribution, and durably enqueue.
    return 'invoked';
  },
});
```

The callback receives the validated command, including authenticated peer metadata. It returns an `Outcome`; without it, prompt, steer and follow-up are rejected. The host owns input delivery, task authorization, tool leases and process lifetime. Invocation means the host accepted the command, not that work completed. Direct dashboard input and peer input must remain distinguishable.

The same RPC session publishes its transcript, activity, model and thinking state. Abort, tool cancellation, rename, model/thinking selection, idle compaction and detach remain available. Managed mode does not advertise or permit session launching, navigation, branching, migration, arbitrary slash commands, restart or process termination. Host filesystem sharing and subagent monitoring are disabled. The host may expose its own container-aware file adapter separately.

## Standalone launcher

A machine without Pi, or without a running Pi TUI, can still host sessions the
dashboard starts: Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity through the native
host, and Pi itself when it is installed. It offers each harness CLI it finds on
its `PATH`, next to its Node.js or in `~/.local/bin` (`STARCHOIR_CLAUDE_BIN` and
the other `*_BIN` variables override the lookup). Enroll as above, install tmux,
and run the launcher as a service:

```sh
npm install -g @starsong/starchoir-agent
starchoir-launcher
```

[`deploy/starchoir-launcher.service`](../../deploy/starchoir-launcher.service) is a
systemd user unit for it. The launcher uses the machine's enrolled identity, does
not appear in the session list, and only accepts launch and resume requests. Pi
TUIs on the same machine keep offering launching as well; either one serves a request.

## Session launching and migration

Session details show the tmux session name for tmux-started Pi processes.
The dashboard's new-session dialog can target any connected machine with a current
extension and enabled launching. Paths, including `~`, resolve on that machine.
Set `STARCHOIR_LAUNCH_SESSIONS=off` before loading the extension to disable its
launch/resume broker and migration support.

With content sharing enabled, session details offer migration to another connected
machine. Choose a new destination directory and relative workspace paths, review
the preview, then approve copying and resuming. The complete session tree and active
branch are transferred; the source stays intact. Hidden regular workspace files
are included, while dependencies, caches, symlinks and special files are excluded.
Host credentials and global Pi settings are not transferred. Bounds are 256 MiB per
snapshot, 5,000 files and 64 MiB per file or session.

The `migration_plan` tool lets the agent suggest a selection:

```json
{"paths":["src","README.md","package.json"]}
```

Use `{"paths":[]}` for session history only, or `{"paths":["."]}` for the workspace.
Planning does not transfer anything; approval happens in the dashboard. Verify the
destination connection before ending the source. Interrupted copies are not retried
and may leave a partial destination directory for inspection.

## File presentation

Enrolled TUI sessions with file sharing enabled receive preview-link guidance before
an agent run. Files presented for opening or downloading use Markdown links, for
example `[report.md](</absolute/path/report.md>)`, rather than bare or backticked
paths. Angle-bracket destinations support spaces and parentheses.

The guidance uses its own system-prompt section and does not send a user message,
wake the model, grant file access or change other prompt sections. Disconnecting,
disabling content sharing or switching away from the file-sharing session removes
it at the next run. Existing sessions load extension updates only when idle.

## Interactive plots

Use `plot_graph` to show an interactive SVG chart directly in the dashboard's
session timeline. For example:

```json
{"version":1,"title":"Daily requests","kind":"line","xKind":"date","yLabel":"Requests","series":[{"name":"API","points":[["2026-01-01",120],["2026-01-02",155]]}]}
```

Choose `line`, `area`, `scatter`, or `bar`, with numeric, ISO date/time, or
categorical x values. Each point is `[x, y]`. Charts support up to eight series,
1,000 total points, and 20 KiB of encoded plot data. In the dashboard, toggle
series, inspect values by pointing or tapping, and pan and zoom numeric or date
axes. **View data** shows the exact values. Plots use normal session content
sharing and do not execute supplied code or load external resources.

## Export folders

The `export_folder` tool lets Pi share an output folder through the current
conversation's dashboard:

```json
{"path":"/absolute/path/to/exports"}
```

Use `{"action":"list"}` to inspect grants, or
`{"action":"remove","path":"/absolute/path/to/exports"}` to revoke one.
Relative paths resolve against the session working directory. Windows drive paths
are supported; WSL uses `wslpath` to find the native mount.

Each conversation stores its export grants with mode 0600 in
`file-exports-<sha256-of-session-id>.json` under the agent state directory.
Grants survive reconnects and reloads, but are not inherited by new or forked
conversations. They are checked on every read, including ongoing downloads.
Invalid or insecure configuration grants no export access. Hidden files, links,
private state and other conversations' uploads remain blocked. File access remains
opt-in per click and requires content sharing.

See the [documentation](https://starchoir.com/docs/), including the [protocol](https://starchoir.com/docs/protocol) and [threat model](https://starchoir.com/docs/threat-model).
