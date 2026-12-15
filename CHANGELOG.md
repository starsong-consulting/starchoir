# Changelog

All notable changes to Starchoir are documented in this file. The format is based
on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the packages
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.0] - 2026-12-15

### Added

- Review held messages, draft access requests and new agents in the optional [Agent Mail panel](docs/dashboard.md#agent-mail). View recent activity and opt into approval notifications on each device. Push alerts omit message contents.
- Grant or revoke direct sending for a session, account and recipient. Session mail cards show requests and outcomes alongside the work. Direct sends skip review, and explicit deny rules still apply.
- Parent sessions can answer ordinary thread questions or forward them to you. A child that finishes a parent task without reporting can send its last reply automatically once its background jobs finish.
- Choose [repository profiles](docs/workflows.md#repository-profiles) for Pi sessions and new threads. Manage supported Pi API keys on the selected machine from Settings > Providers.
- Open [previews](docs/files.md#previews) as tabs, move panes to separate windows and back, and refresh a file when the session reports a change. Preview comments support mentions, attachments and audio or video timestamps.
- Share a [Markdown scratchpad](docs/files.md#scratchpad) with a session and view supported Mermaid diagrams in messages.
- [Clear conversation](docs/sessions.md#session-actions) starts an empty branch in an idle Pi terminal session. The session keeps its model, thinking level, name, labels, threads and dashboard draft. Earlier messages remain in Pi history.
- Open a child thread from [its card in the conversation](docs/threads.md#where-threads-appear) or drag it into a tab or split. Verified coordinator messages link to the sender's session when available.

### Changed

- Large pasted or dropped PNG, JPEG and WebP files can be resized before upload. The file picker keeps the original.
- A linked thread path sits above the composer. Sidebar shortcuts follow the displayed order, rail counts sit below their icons and older messages stay at full contrast. Usage graphs estimate the time short or allowance left at reset.
- Agent profile settings distinguish the current assignment from edits to the shared library. Narrow screens use a section picker. Control activity distinguishes a delivery receipt from a completed action.
- OpenClaw 0.1.7 bundles the updated Starchoir client and protocol. Clearing context is specific to Pi terminal sessions.

### Fixed

- Peer messages wait through automatic and manual Pi compaction. The receiving agent saves waiting messages locally and can resume them after a restart. It never repeats an uncertain handoff to Pi.
- Agents check whether the coordinator supports thread answers and file change notifications before sending them. Trying either feature on a 0.5 coordinator no longer disconnects the session.
- The dashboard waits up to a minute for Agent Mail decisions, grants and revocations without retrying. Incomplete previews fail before the coordinator issues an approval ticket.
- Compact pane headers prioritize session titles and controls. Harness switches show progress in the pane without leaving a persistent notice.
- Long file paths in tool previews keep the filename and extension visible. Shell command previews still show the start of the command.

See [upgrading from 0.5](docs/upgrading.md#upgrading-from-05) for setup and compatibility.

## [0.5.0] - 2026-12-14

### Added

- [Starchoir Voice](docs/machines.md#pair-a-local-computer-with-starchoir-voice) pairs a computer through dashboard approval. The agent package includes `starchoir-voice` for pairing, starting the launcher, checking enrollment and removing the local key.
- [Agent profiles](docs/workflows.md#agent-profiles) let a lead assign implementation, research and review to visible worker threads with their own models and instructions. Profiles are off by default. The OpenClaw plugin (0.1.6) includes the updated tool definitions.
- Idle Pi sessions on supported `openai-codex` models can choose Auto, Standard or Maximum in the [context meter](docs/harnesses.md#pi). The choice applies to the current session and model.
- Add comments to several file previews and send them together to the source session. Drag session mentions into tabs or splits. Media players can loop, and images can be panned at any zoom level.

### Changed

- Each browser tab can restore its layout after a restart. Short layout keys work in the same browser profile. Nested threads can collapse, and history and fork controls are available in every conversation pane.
- Jump lists recent online sessions. On mobile, send a query to the Dispatcher from Jump. A Dispatcher request can finish silently, return a short answer or invite you to open the session after the turn ends.
- Dashboard launches are spaced at least five seconds apart, with a rolling limit of 25 in three minutes.
- The coordinator serves eligible local previews directly and avoids scanning every archive entry when pruning expired conversations.

### Fixed

- Relative links in Markdown previews resolve beside the document. Unknown file types can open as UTF-8 text, including files with no extension.
- Session names persist across views. Resumed messages load before earlier harness history, and Pi messages that arrive before their receipts no longer leave queued previews behind.
- An explicit **Force quit** now stops Pi even when shell cancellation hangs.
- Mobile menus stay above alerts and the composer has more room. Account activity and forecasts agree across the sidebar and session views.

See [upgrading from 0.4](docs/upgrading.md#upgrading-from-04) for rollout order and compatibility.

## [0.4.0] - 2026-12-12

### Added

- Run [Mistral Vibe](docs/harnesses.md#mistral-vibe) with `vibe-acp`. Sign in through the browser, choose a model and thinking level, queue messages and start threads. Vibe can resume a saved session after its first turn. Switching away from Vibe shares recent messages only.
- The OpenClaw plugin (`@starsong/starchoir-openclaw` 0.1.5) recognizes Vibe as a target for threads and harness switches.

### Changed

- Each pane has a thread picker in place of the row of buttons at the bottom.
- Notification clicks focus an existing pane for the conversation, including in another dashboard window.

### Fixed

- Sending a message while its files are uploading keeps the active transfers running.
- A harness switch retries an expired model selection in the destination it already started.
- Retired sessions no longer replay their queues. The dashboard checks delivery receipts in batches.

## [0.3.0] - 2026-12-12

### Added

- Each dashboard window can focus on a project or a group of threads. Thread groups in the sidebar can collapse and expand.
- When switching harnesses, you can choose the destination model and wait until your first message to start the new turn. The new session receives recent context, and roles and threads follow the conversation.
- `end_session` without a `localId` ends the calling session once its current turn is over (status `ends_after_turn`). Call `archive_session` first to also hide it.
- `thread_create` checks the requested model against the target harness and suggests the closest names when there's no match.
- System tags: coordinator-owned key/value tags per conversation that sessions can read in `thread_family` but not change. Threads inherit the inheritable ones, and a conversation continued under another id keeps all of them. The Dispatcher is now the conversation tagged `role=dispatcher` (assigned once to the first local Claude session named Dispatcher), so a name alone no longer makes a session the Dispatcher.

### Changed

- The optional [mail broker](packages/mail-broker/README.md) now uses Starchoir Agent Mail. Install the service and configure a token for each granted machine before updating the broker.
- Model pickers remember the last catalog from each machine.

### Fixed

- Retrying a queued message no longer submits it twice.
- Resuming the original conversation after switching harnesses now opens that conversation.
- The expand button stays inside the message box and appears from the third line.

## [0.2.0] - 2026-12-11

### Added

- On Linux with a systemd user manager, each launched session runs in its own
  systemd scope and can use at most 80% of the machine's CPU and memory, together
  with everything it starts. `STARCHOIR_AGENT_SHARE` sets the percentage and
  `STARCHOIR_AGENT_LIMITS=off` turns the limit off.
- `notify_user` tool: a session can show the user a short notification in the
  dashboard, sent as a push notification when no dashboard is in front.
- `resume_session` takes `show`: `open` shows the resumed session, `notify` sends
  a "ready" notification with a link, `none` does neither.

### Changed

- Asking the Dispatcher no longer opens its pane. It acts, notifies you or opens
  its pane, depending on the request.
- The Dispatcher prompt, thread briefs and form answers and notes use the session
  composer: session mentions, rich paste, uploads and Markdown preview. Form text
  fields use the full width.
- Messages from other sessions in Claude Code transcripts show as messages under
  the sender's current name, and JSON message bodies show as fields.
- Tab rows scroll with the mouse wheel without a scrollbar, session actions of a
  tabbed pane sit at the end of its conversation's button bar, and tabs of
  sessions waiting for you pulse.
- A quote's copy button copies the quote's contents with one level of quoting
  removed.
- The dashboard renders far less often while idle and while typing, off-screen
  transcript rows skip layout, and switching sessions is faster.
- ccrider transcript search costs less and no longer blocks transcript reads.

### Fixed

- A peer or thread message queued behind a native session's running turn was
  dropped when the session's connection to the coordinator broke, for example
  during a coordinator restart, while the sender kept seeing `accepted`. It now
  stays queued and runs after the turn. A message the coordinator accepted that
  the recipient refuses or drops later sends the sender a `[Starchoir delivery]`
  follow-up, and outcomes that settle after a reconnect reach the coordinator.
- A renamed session kept its old name in some views and after a reload.
- The transcript's reading position jumped when an image loaded inside the
  message at the top of the view.
- Session mentions in the secondary composers hid the session's name.

## [0.1.0] - 2026-12-10

### Added

- npm packages: `@starsong/starchoir` (coordinator, `starchoir` CLI and the built
  dashboard), `@starsong/starchoir-agent` (Pi extension, `starchoir-enroll` and the
  native harness host) and `@starsong/starchoir-openclaw` (OpenClaw plugin).
  Install the agent with `pi install npm:@starsong/starchoir-agent`. The
  coordinator package serves its bundled dashboard without a checkout.
- Continuous integration runs typecheck, build, tests and the package check;
  `v*` tags publish the three packages to npm with provenance.
- CONTRIBUTING.md, SECURITY.md and this changelog. The README is rewritten for
  new users; the detailed feature reference moves to `docs/sessions.md`,
  `docs/dashboard.md` and `docs/files.md`.
- `starchoir start` runs the coordinator in a terminal, shows the admin token once
  on the start that creates it and opens the dashboard.
- `--host <ip> --dangerously-expose-to-network` lets `start` and `serve` listen on
  an address other than 127.0.0.1, with a warning on every start.
- `starchoir-launcher` in the agent package starts and resumes dashboard sessions
  on a machine without a running Pi TUI.
- User documentation at [starchoir.com/docs](https://starchoir.com/docs/), built
  from `docs/` by `scripts/docs-site/build.mjs` and deployed with the landing page.

### Changed

- Launchers offer Claude Code, Codex and Antigravity wherever their CLI is found
  (PATH, next to Node.js or `~/.local/bin`), as Gemini CLI already was.
  `STARCHOIR_<HARNESS>_BIN` now only overrides the lookup.
- Breaking: the project is renamed from PiRC (Pi Remote Coordinator) to
  Starchoir. Environment variables, state directories, the enrollment command,
  the systemd unit and launchd label, the OpenClaw plugin and channel id, the
  MCP server, capability headers, cookies, browser storage keys and custom
  session entry types use Starchoir names.
- Environment variables are named `STARCHOIR_*`. `PI_REMOTE_*` and `PIRC_*`
  variables still apply when the `STARCHOIR_*` variable of the same name is unset.
- Coordinator state lives in `~/.local/state/starchoir`. `starchoir serve` moves an
  existing `~/.local/state/pi-remote-coordinator` there and leaves a symlink at
  the old path.
- Agent state lives in `~/.local/state/starchoir-agent`. An existing
  `~/.pi/remote-coordinator` stays in use until it is moved by hand with all
  agent sessions stopped. The same applies to `~/.openclaw/pi-remote` (now
  `~/.openclaw/starchoir`) and `~/.local/state/pi-coordinator-link` (now
  `~/.local/state/starchoir-link`).
- The enrollment command is `starchoir-enroll` (was `pi-remote-enroll`); the
  OpenClaw plugin id is `starchoir` (was `pi-remote`).
- The deployment templates are `deploy/starchoir.service` and
  `deploy/net.example.starchoir.plist` and run the npm-installed coordinator.
- Older headers, cookies, storage keys, entry types, layout files and session
  links are still read, so existing agents, browsers and transcripts keep
  working across the upgrade.

See [moving from a PiRC install](docs/upgrading.md#moving-from-a-pirc-install)
for the migration steps.

## Development history before packaging

Starchoir was developed from September to December 2026 and used from source
checkouts before the npm packages existed. The main steps, in order:

- Pi sessions connect through an extension with Ed25519 machine enrollment,
  revocation and outbound WebSockets; a loopback-only coordinator serves a web
  dashboard with an admin token login, session inventory, prompt, steer,
  follow-up and abort, and a durable command ledger.
- Remote questionnaires, terminal confirmations, model and thinking controls,
  compaction, reloads, slash commands, conversation tree navigation and forks.
- Private file uploads, previews and downloads, folder export, encrypted web
  push notifications and device-local input recovery.
- Session launching in tmux, resume of ended conversations and migration of a
  session with selected workspace files to another machine.
- Cross-machine peer messaging, the OpenClaw channel plugin, an isolated mail
  broker and the coordinator link between two coordinators.
- Workspaces with directional access rules and per-message approval.
- Conversation goals, attention flags, scheduled wake-ups, saved workflows,
  channels for webhook events and private secret requests.
- Native Codex, Antigravity, Claude Code and Gemini CLI sessions through the
  native host, with provider login from the dashboard, approval modes and
  harness switching between Pi and native harnesses.
- Threads with their own panes, a tiling dashboard with tabs and splits, a Work
  overview, the Dispatcher, usage and quota forecasts, and rich file previews.
- Licensed under AGPL-3.0-or-later.
