# Sessions and agents

How Starchoir connects to agent sessions and what the dashboard can do with them:
controls, messaging between sessions, workspaces, maintenance, forks and harness
switching. The dashboard interface itself is described in [dashboard.md](dashboard.md),
file transfer and secrets in [files.md](files.md), and setup in
[deployment.md](deployment.md).

## Summary

- Ed25519 per-machine enrollment, revocation and outbound authenticated WebSockets.
- Native [OpenClaw channel and tools](../packages/openclaw-extension/README.md) for bidirectional, opted-in agent messaging, with a Pi `claw` convenience tool and isolated conversations.
- An administrator-approved [coordinator link](../packages/coordinator-link/README.md) relays opted-in session discovery, follow-up messages and scoped replies between two coordinators.
- Single-user admin login with a generated credential and secure session cookie.
- All-session browser inventory, machine filter, bounded activity, prompt/steer/
  follow-up, and confirmed abort. **Full cwd is displayed by default.**
- Use the approval icon beside the harness picker to change a supported native
  conversation's policy. Updated Antigravity bridges accept changes while busy;
  new Starchoir Antigravity conversations (including handoffs) start with native
  **Skip tool approvals** on. Disable it in **Session details** for that
  conversation's next exact restart. See [approval modes and their consequences](protocol.md#conversation-approval-modes).
- Open the composer's context percentage to see the last reported window. Pi can
  switch to a registry model with a different capacity. For eligible Codex
  models, choose a thread budget for the next resume or reset to the native
  default. See [context window controls](protocol.md#context-window-controls).
- SQLite metadata/audit and local durable command deduplication. "Invoked" means
  the Pi API was called, not that a task completed. No exactly-once effects claim.
- Opt-in dashboard launches of fresh local Pi TUIs in tmux via a compact **+** control, with absolute or `~/` working directories and ten saved recent paths. The directory is checked on the selected host when the field loses focus; missing path segments can be created after explicit confirmation. Remote checking requires a current launch agent. When its exact launch connects, the new conversation stays pinned at the top of the sidebar with a colored New marker until selected, then joins timestamp ordering. The launch overlay closes without switching conversations or closing the desktop sidebar.

## Compatibility

Supports **Earendil Pi on Node 24+**, assuming compatibility regardless of Pi
version. Verified with fake agents, a fake Pi API, DOM UI tests, isolated package
installation and real Pi 0.99.1/0.99.2 TUIs using a fixture provider for
thinking, model and reload controls.

## Live content sharing and limits

Live content sharing is on by default: a connected session streams user and
assistant text, tool arguments and tool output to the authenticated dashboard, and
backfills the last 30 entries of the session branch so a new view is not empty. Tool
images are shared as bounded previews. The most recent 30 entries per conversation
are kept in the coordinator's database for display while the session is offline;
everything else is memory-only. Thinking and non-image media are excluded, and
capture is disabled with `STARCHOIR_CONTENT=off` or
`/starchoir disconnect`. See [docs/protocol.md](protocol.md)
and [docs/threat-model.md](threat-model.md) before enabling it on sensitive work.

Single administrative principal; no team accounts, complete transcript archive,
full Pi queue inspection or command cancellation.
Dashboard controls include prompt delivery, steering, follow-up, abort, model
selection with searchable type-ahead, thinking level, compaction, extension reload
and session renaming. The composer stays at the bottom while session content and
queued messages scroll above it. On mobile and coarse-pointer devices, Return
adds a line and only the Send button submits. On desktop, Enter submits or queues
while disconnected; Shift+Enter adds a line. Model and thinking controls sit below the input, with
thinking availability explained by its tooltip. Rename is beside the sticky
session title; reload and compaction are inside the session info panel. Steer/follow-up run
immediately if Pi is idle, otherwise use Pi's native delivery modes. Local permission dialogs remain owned by the original TUI. See recovery
procedures before retrying uncertain commands.

The **Usage** control beside the context indicator shows session input/output/cache
tokens and catalog cost estimates. Provider account readings show Codex plans,
allowance windows and reset times; OpenRouter key spend, spending budgets and
reported free-model counters; and DeepSeek balances. Other providers can expose
rate-limit windows through response headers. Account/key values are shared across
sessions. Missing readings stay unavailable. Reads use credentials locally on the
Pi host and never send them to the coordinator. The panel refreshes once a minute
while open and visible; it makes no model requests.

Provider failures remain visible even when the model returns no text. Usage and
rate limits appear above the composer and in session activity/sidebar indicators;
the conversation retains a canonical error entry. A successful response or model
change clears the active failure. Reset times appear when reported. Quota checks
do not retry work, switch models or change provider access.

Incoming intercom messages start as a compact sender-and-body preview. Expand one
to read the full message, copy its body, or view its thread. Reply requests and
unverified-relay warnings stay visible while collapsed. The details retain the
original envelope, including reply instructions and delivery timestamps.

## Questions from Pi

To answer `ask_user_question` from the browser, install a version of
`@juicesharp/rpiv-ask-user-question` that emits the `rpiv:ask-user:remote-request`
event and accepts `rpiv:ask-user:remote-answer`, then reload the original Pi TUI.
Question data is sent only when live content sharing is enabled. Pending
questions are held in coordinator memory and disappear when the agent
disconnects; reconnecting while the dialog is still open republishes them. The
terminal remains available; the first completed answer wins.

## Conversation goals

In a connected interactive Pi session, use `/goal set <objective and acceptance criteria>` in the dashboard composer or terminal. Example: `/goal set Fix the failing import and verify the package builds`. Use `/goal status`, `/goal pause`, or `/goal resume` to inspect or control it. Abort stops the current run.

The agent records evidence with `goal_checkpoint`. A new progress checkpoint permits one continuation, up to five per start or explicit resume. Completion, a blocker, missing progress, an abort, or a provider error stops the loop. Reloading restores the checkpoint paused; a fork does not inherit authorization to continue. A goal grants no additional permissions.

## Attention flags

An agent can call `needs_attention` to flag its session without asking a question or interrupting work. The session and its project show the flag, including when the project is collapsed. The flag survives reconnects and reloads, and clears when a user message is delivered or the user selects **Dismiss** in the session. It does not send a push notification.

## Archiving sessions

Use **Archive from sidebar** to hide a session without stopping it or deleting its
history. Search and Jump can still find it. Agents can call `archive_session` for
their own conversation or a direct child; an archived child remains visible while
it is online. The Dispatcher can archive or restore other dashboard sessions when
acting on the operator's request in the current dashboard turn.

## Cross-machine session messaging

The sidebar's **Cross-machine messaging** settings let the administrator opt
machines in individually. Both sender and recipient machines must be enabled;
default is off. Enabled machines can discover live session names/state and send
messages that may start work or modify files. Enable only machines you trust.
Discovery does not expose working paths, transcripts, credentials or file access.

Connected Pi extensions provide `remote_sessions`, `remote_message` and
`remote_message_status` tools. Send only explicitly authorized nonsecret tasks.
Address a session by the machine and localId returned by discovery. They name
the conversation, so they stay valid across reloads, resumes and reconnects; the
coordinator delivers to the runtime that runs it at send time, and replies reach
the original sender's conversation the same way. Older full session IDs are still
accepted. Messages are follow-ups by default; steering is for authorized
corrections. The coordinator stamps the authenticated sender and uses the native
durable command ledger. Accepted is not invocation; invoked is not task
completion. Check the original message ID after uncertainty rather than resending.

Other extensions can import `coordinatorPeers` from
`@starsong/starchoir-agent/dist/index.js` and use `coordinatorPeers(pi).sessions()`,
`.send({ machine, localId, text, mode? })` and `.status(messageId)`.
The versioned local event-bus API uses the installed remote extension's existing
signed connection, never an administrator credential. Calls have bounded payloads,
four pending requests per session, ten-second network timeouts and no automatic
replay. Machine permissions are checked on every request and survive restarts.
Existing terminals need `/reload` for these tools and methods.

## Workspaces

Choose **+ New workspace…** from the sidebar workspace picker to create and
switch to a space. In a session's **Info**
panel, select its workspace and choose **Move session**. Existing sessions start
in **Default**. A workspace filter applies to the session list, search and Jump.
Choose the workspace when launching a new session; resumed conversations keep
their assignment, and dashboard branches, migrations and Clear replacements
inherit it. Locally started sessions without an assignment use **Default**.

Starchoir peer discovery only lists sessions in the sender's own workspace. To send
across workspaces, copy the recipient's **Peer address** from its Info panel and
give the exact address to the sender. An updated sending extension reports
`approval_pending`. Open **Approvals** to review the exact message and approve
or reject it. Approval is for one message, not a thread or a pair of sessions;
replies across workspaces require their own approval. Pending requests expire
after five minutes, on endpoint disconnect or movement, or on coordinator
restart. Do not retry a pending message; check its original ID for status.
Clients without approval support are denied across workspaces until reloaded.
Both machines must still opt in to peer messaging. Click the **Workspace settings**
gear next to the workspace picker, then select the source, target and access level.
Rules are directional. A rule for one target overrides **All other workspaces**.
Read access lets `remote_history` read bounded pages of shared user and assistant
messages from live sessions. Shared-file access lets `remote_read_file` read
files linked in shared messages, subject to the target session's file rules.
Neither grants transcript access in the other direction or changes file grants.

The dashboard operator can see and manage all workspaces. Workspaces govern
Starchoir peer routing, not filesystem access, credentials, the shared project
catalog, or independent messaging tools such as local Pi intercom.

## Active subagents

Open **Subagents** in the selected conversation to see its active children, roles,
models, caller-facing goals, elapsed time and token counts. This is a read-only
current-parent view, not a machine-wide inventory or completed-run history.
It supports the installed `pi-subagents` extension's public Fleet v1 status DTO;
missing/older providers, stale snapshots and disconnected parents show unknown
activity rather than asserting no work. Existing terminals need `/reload`.

The bridge sends only fixed untargeted `status` RPCs, at most one in flight, every
five seconds when replies arrive. It never launches, stops, steers, inspects
transcripts or requests accounting. Live content sharing must be enabled.
Snapshots contain bounded public fields (40 entries/8 KiB), stay memory-only and
are fetched by the browser on demand. Parent shutdown does not stop detached
children and removes their completion-delivery listener.

## Coordinator-managed reloads and restarts

Open the sidebar **Actions** menu and choose **Reload all sessions when idle**
to apply installed Pi extensions, or **Restart all sessions when idle** to
relaunch supported session processes. Review the scope and eligible session
count before scheduling. With a machine filter selected, the same menu offers
both commands for just that machine. Session details also offers per-session scheduling.

These are one-shot requests stored on the coordinator. Closing the dashboard,
switching sessions or restarting the coordinator does not cancel them. Each waits
for its exact Pi runtime to be connected and idle, with no native queued messages
or open prompts. New or replacement sessions do not inherit a pending request.
Reloading uses the files already installed on each host; it does not update packages.

**Actions > Manage maintenance requests > Cancel waiting requests** cancels requests that have not been sent. Requests
already sent to Pi retain their receipt state; uncertain deliveries are not resent
automatically. This works with existing extensions that support remote reload, so
no manual extension reload is needed to enable the scheduling control.

## Slash commands

Type `/` at the start of the composer to see registered extension commands,
prompt templates and skills, plus `/compact`, `/reload` and `/quit`. Suggestions
filter as you type. Use Up/Down and Tab or click to choose; Escape dismisses the
popup. Add arguments on the same line, then Send (or desktop Enter) and confirm
execution. Pi must be idle with no native pending
work, question or terminal prompt. Unknown/unadvertised commands are rejected,
not sent to the model as accidental prompts. Commands can start model work or
open dialogs in the original terminal; terminal-only menus still need that TUI.

Messages that do not start with `/` remain literal text without command/template
expansion. Commands are sent separately from the message queue and clear the
composer only after confirmed acceptance. Declined or unconfirmed commands stay
in the composer, with no automatic retry. `/quit` uses the confirmed End session workflow.
Command discovery is limited to 40 entries/6 KiB and omits source-file locations;
use the original terminal for commands outside that list. `/reload` advertises
command support in existing terminals.

## Context usage and session actions

### Terminal confirmations and MCP approvals

In Pi TUI sessions with content sharing enabled, native
`confirm` and two-to-four-option `select` dialogs appear in the dashboard.
The terminal remains usable: its choice or an explicit dashboard choice resolves
the same native call, and the first answer wins. The dashboard shows elapsed
waiting time. It never restores saved approval choices or retries delivery.
Submission holds contain only session/request IDs and a timestamp; they survive
coordinator restarts and reconnects until native closure. Coordinator acceptance
is not confirmation that Pi resolved the dialog.

Persistent-trust choices, recognized credential-bearing prompts and oversized
prompts stay terminal-only. Custom dialogs, text input, unavailable UI capabilities
and sharing-disabled sessions show a terminal-UI notice without reply buttons.
A custom UI can be a progress view, so its notice does not claim approval is
required. No terminal keystrokes or private SDK APIs are used. Existing sessions
need an idle `/reload` to receive the extension; an already-open dialog must be
answered in its terminal first.

The thinking icon carries a current-level badge (`off`, `min`, `L`, `M`, `H`,
`XH`, or `MAX`); its tooltip and native selector retain full level names.
During native manual or automatic compaction, the composer and list show
**Compacting** with a blue activity dot. All message modes wait in the browser
queue until compaction finishes. Remote compaction marks the session busy before
Pi starts preparation, and stale sends are rejected before calling Pi's message
API. Completion, failure and cancellation clear the guard and indicator.
Existing terminals need `/reload` for live compaction reporting.

The composer shows estimated context usage as a percentage pill: green below
75%, amber from 75%, and red from 90%. Full token counts are in its tooltip.
Unknown usage (including immediately after compaction) is shown as `?`, not zero.
Offline values have a dashed outline and are marked last known in accessible text. This is current model context usage,
not cumulative token consumption.

**Session details** has a sticky, grouped icon-and-label action bar above the
session facts and activity. Clear, Compact, Reload/Later, Clean, Detach and End
stay directly accessible, including on mobile. Left/Right and Home/End move among
enabled actions; Escape closes the panel. Unsupported controls remain visible
with their capability explanations. **Move** opens a separate Prepare, Review,
Move form with workspace, selected-path and history-only options. Going back or
closing the panel preserves its inputs, preview and background progress.
**Workflow** opens a Bretto board associated with the conversation in this browser.
Paste a board URL from `https://bretto.org`; the embedded board uses your Bretto
login and board permissions. Bretto must explicitly allow the dashboard origin for
embedding. If the browser blocks third-party cookies, use **Open in Bretto**.
To link individual existing cards, give Pi, Codex or agy the card links and ask
it to attach them to this conversation. Its `conversation_record` tool stores
references on the coordinator. Open **Session details > Linked Bretto cards** to
follow a link with your own Bretto access. Ask the agent to remove a link to
detach it without deleting the card. See [conversation records](protocol.md#conversation-records).
**Clear** calls Pi's native `/new` operation: a fresh conversation in
the same directory and terminal, using native new-session configuration. Old
history and device-local drafts remain associated with the old conversation.
It requires idle Pi, no native or local queued work, and no outstanding question.
The dashboard selects the replacement only after Pi supplies its exact receipt;
request acceptance alone is not completion.

## Detach and end sessions

**Session details > Detach** disconnects that Pi runtime from the dashboard;
its terminal and active work continue. Reconnect in the terminal with
`/starchoir connect`. Detaching is not tmux's terminal-client detach operation.

**End session** requests Pi's native graceful shutdown. It requires idle Pi, no
native pending messages, and no outstanding question or terminal prompt. Both
actions require browser confirmation and discard this tab's queued messages and
pending settings for the conversation. They do not delete saved conversation
history or restore workspace files. In-flight work may already have arrived.
Connection closure alone does not prove process exit; check the original terminal
if completion is uncertain. Neither action is automatically retried.

Existing terminals need `/reload` to advertise these capabilities.

**Session details > Delete** removes an offline conversation from the coordinator,
including all its runtime entries, retained content, command records, reload jobs,
related migration records and assigned label. Every runtime for that conversation
must be disconnected, and deletion is blocked while a related migration is active.
A confirmation is required. This does not delete Pi's session files or saved browser
inputs. If Pi reconnects to that conversation, it can appear again. Deleting command
records also removes their coordinator-side deduplication and audit history.

## Conversation tree and forks

Message-header icons jump to a historical point, fork at a user message, or switch
between sibling branches. The copy icon offers raw Markdown or formatted text
from the captured message; rich clipboard support includes both HTML and plain
text. These controls share the timestamp line, without adding transcript rows.

The **Conversation tree** icon in the top navigation opens a compact, searchable
outline. Choose messages, branch points, or all entries; optionally restrict it to
the current branch. Select a row to preview it in the shared action panel. Arrow
keys and Home/End move the selection. Current-branch entries have an accent line.
**Jump here** selects a historical point; **Fork session** creates a separate
conversation at a user message. Both require idle Pi with no queued work or
pending question. Clicking the action requests navigation directly. Workspace
files are never restored.
The dashboard follows the attributable replacement runtime or fork when Pi confirms
it through registration. Invocation acknowledgements alone are not completion.

Tree data is fetched when the selected conversation is ready for navigation, or
on demand, in bounded pages (up to 2,000 entries), only while content sharing is
enabled. Previews include user/assistant text, not thinking. Persisted message
identities support inline navigation across extension versions. Live messages need
the current extension's identity metadata; unmatched messages offer a tree search.

Use the harness picker beside the model to continue in a different harness on the
same machine and in the same directory. With a capable coordinator and a source
that supports graceful end, choosing a harness keeps the conversation URL and
composer. New text sent during the switch waits in a coordinator FIFO until the
exact destination receives the archive pointer. Resolve pending work and approvals
normally; the coordinator only requests end on the idle source. Use **Inspect
switch inputs** to check a receipt or recover held text. **Stop switch** stops
future dispatch without cancelling anything already attempted.

Claude Code is offered on a host configured to launch Claude, as a seamless
switch, a linked conversation or a thread fork. A launch receipt alone does not
retire the source of a seamless switch: Claude must authenticate locally,
connect, and acknowledge the pointer prompt.
Queued messages need their own delivery receipts before the idle source ends.

Without graceful end support the picker offers a separate linked conversation.
Check the source archive ID, optionally
enter a next instruction, and choose **Continue in [harness] · send archive pointer**.
This starts the linked conversation, opens it, and sends a pointer to the source
transcript. Neither composer nor queue is transferred. On a linked destination,
**Use source archive** in Session details sends the pointer without another launch.
The command receipt confirms prompt delivery. If delivery is uncertain, check its
receipt instead of sending again.

The pointer asks the destination to continue with its current context and latest
instruction. Consult the transcript only for a missing detail. For a Pi source,
the bridge verifies the registered JSONL path on the same host and supplies its
initial byte limit. Direct filesystem access uses existing permissions only.
Antigravity and Claude Code have turn-scoped MCP tools for the selected snapshot:

- `recent_source_messages` returns the newest user and assistant text snippets.
- `search_source_archive` finds literal text with optional role, type, and time filters.
- `read_source_entry` reads a bounded entry preview by ID or Pi byte offset, with optional neighboring entries.
- `read_source_archive` still accepts `{offset}` (or `{}`) and returns a raw text page and optional `nextOffset`.

[Query fields and limits](protocol.md#handoff-transcript-queries) differ
between Pi JSONL and native indexed sources. No tool accepts a path or exports a
folder. Pi sources need no index. Codex and Antigravity sources require ccrider
on the host's PATH or in `/usr/local/bin` and a unique, nonempty provider entry
in `~/.config/ccrider/sessions.db`. Pi and Codex receive a filtered `ccrider view`
reference; Antigravity and Claude Code can query indexed message text. Use **Allow once** if
prompted. Retrieved contents are shared with the destination harness and its
provider, independent of dashboard chat filters. If verification fails, inspect
the receipt and recover held inputs before starting another handoff.

Offline conversations offer **Resume now** above the composer when automatic resumption is available.
With session launching enabled, this starts Pi with that conversation
on its original machine. The coordinator launches locally when its protected agent
identity matches; remote machines use another connected client with resume support.
That client can continue its own work. An unreachable machine shows an explanation
and a manual command. Existing clients need `/reload` to advertise resume support.
Confirm the original Pi process has exited, not merely disconnected, before resuming.
The dashboard follows the exact launch when Pi connects and retains conversation drafts.
New tmux sessions use readable task or directory names with unique identifiers. A resumed
conversation keeps the same tmux name across retries and checks for an existing legacy
resume session. Remote clients need the current extension for readable names; older clients
continue using the legacy format until reloaded.
Expand **More info** for manual commands and `/starchoir connect`, including for custom session storage.

## Model and thinking choices

Model and thinking controls are editable at any point. Both apply while Pi works
or has native messages queued, using the same setters as its TUI. They affect
subsequent model requests, not a response already streaming. Existing extensions
without `modelWhileBusy` or `thinkingWhileBusy` support wait for idle Pi; reload
them while idle to enable changes during work.

Opening the picker refreshes Pi's provider catalogs with a bounded network request,
then transfers the available model list. Failed refreshes retain Pi's cached models.
Only models that the selected Pi process can discover and authenticate are listed;
the dashboard does not invent provider model IDs. Existing clients need `/reload`
to enable provider-catalog refresh.

If both settings are pending, model selection is confirmed before thinking is
applied. This tab's queued messages wait for setting confirmation. Pending choices are tab-local: keep the
dashboard open. Refreshing or logging out discards unapplied choices.
