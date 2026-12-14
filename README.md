<img src="apps/web/public/icon.svg" alt="" width="72">

# Starchoir

Starchoir is a self-hosted control room for coding agent sessions that run on your
own machines. One web dashboard shows every connected session, lets you answer
their questions, steer them, start new ones, split work into threads and hand
work between agents, from a desktop browser or a phone.

It is built for one person who runs many agent sessions across several machines
(a workstation, a few servers, a laptop) and wants to supervise them from one
place without moving them into a hosted service. Sessions keep running where
they are; Starchoir connects to them.

Supported agents:

- [Pi](https://github.com/earendil-works/pi) sessions started normally in a
  terminal, through the `@starsong/starchoir-agent` Pi extension.
- Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity sessions, launched from the
  dashboard and bridged by the native host that ships with Starchoir.
- OpenClaw assistants, through the
  `@starsong/starchoir-openclaw` channel plugin.

```text
Pi TUI + extension    --+
native harness bridge --+-- outbound HTTPS/WebSocket --> reverse proxy --> coordinator <-- browser
OpenClaw plugin       --+                                (e.g. Tailscale)   (127.0.0.1)
```

Each agent opens an outbound, authenticated WebSocket to the coordinator,
registers its session, publishes state and activity, and accepts the controls
the dashboard sends. The coordinator stores metadata in SQLite and serves the
dashboard.

## Features

Sessions and control

- Live inventory of sessions across machines, with state, activity, model,
  context usage, token usage and provider quota readings.
- Prompt, steer, follow-up, abort, model and thinking level selection,
  compaction, extension reload, rename, archive and end.
- Answer agent questions, forms, terminal confirmations and tool approvals from
  the browser; change a native conversation's approval mode.
- Launch new sessions in tmux on any enrolled machine, resume ended
  conversations, and migrate a session with selected workspace files to another
  machine.
- Fork at any user message, browse the conversation tree, start threads, and
  switch a conversation to a different harness with a pointer to its transcript.
- Durable command ledger: uncertain deliveries are reported as uncertain and
  never resent automatically.

Coordination between agents

- Opt-in messaging between sessions on different machines, with replies routed
  to the original sender.
- Workspaces that group sessions and gate messages between groups with
  per-message approval.
- Channels that collect events from webhooks (Alertmanager or generic) for
  agents to claim and resolve.
- A coordinator link that relays opted-in sessions and messages between two
  coordinators.

Dashboard

- Panes and tabs for sessions, threads and file previews; labels, full-history
  search and a fuzzy Jump overlay.
- Sounds and push notifications when a session needs input.
- Device-local drafts and queued messages that survive reloads and reconnects.
- File upload, download and previews (images, PDF, CSV, JSON, Markdown, HTML,
  audio, video, SVG, STL, STEP, KiCad and more), folder export, and masked
  secret requests that keep values out of the transcript.
- Markdown and math rendering, keyboard navigation and a mobile layout.

The [documentation](https://starchoir.com/docs/) describes each feature.

## Requirements

- Node.js 24 or later on the coordinator and on every agent machine.
- An HTTPS reverse proxy on the coordinator host for access from other devices.
  [Tailscale](https://tailscale.com) Serve is the recommended option.
- For Pi sessions: [Earendil Pi](https://github.com/earendil-works/pi).
- For launching sessions from the dashboard: a POSIX host with tmux, and the
  harness CLIs you want to offer.

## Quickstart

This sets up a coordinator reachable over Tailscale and connects one machine.
[Getting started](docs/getting-started.md) covers each step in detail, including
service files and other proxies.

1. Install and start the coordinator on the host that will run it. Set
   `STARCHOIR_ORIGIN` to the host's HTTPS tailnet name:

   ```sh
   npm install -g @starsong/starchoir
   STARCHOIR_ORIGIN=https://coordinator.example.ts.net starchoir start
   ```

   The server listens on `127.0.0.1:8787` (`STARCHOIR_PORT` changes the port).
   On first start it generates an admin token, shows it in the terminal once
   and opens the dashboard in the browser. The token stays in
   `~/.local/state/starchoir/admin-token`. To try it on this machine only, run
   `starchoir start` without `STARCHOIR_ORIGIN` and use `http://localhost:8787`.

2. Publish it over HTTPS inside your tailnet:

   ```sh
   tailscale serve --bg --https=443 http://127.0.0.1:8787
   ```

3. Open `https://coordinator.example.ts.net` and sign in with the admin token.
   Keep it in a password manager; never paste it into an agent prompt, URL or
   shell argument.

4. Enroll a machine. For dashboard approval, use [Starchoir Voice](docs/machines.md#pair-a-local-computer-with-starchoir-voice)
   and continue with step 5. To enroll by token instead, write a one-time token
   (valid for ten minutes) into a private directory on the coordinator host:

   ```sh
   starchoir enroll-token ~/.local/state/starchoir/enrollment-token
   ```

   Copy the file over SSH into a mode-0700 directory on the agent machine, then
   run there, outside Pi:

   ```sh
   npx -p @starsong/starchoir-agent starchoir-enroll https://coordinator.example.ts.net /path/to/enrollment-token my-laptop
   ```

   Delete the token file afterwards.

5. Install the Pi extension on that machine and start Pi, or `/reload` a running
   session:

   ```sh
   pi install npm:@starsong/starchoir-agent
   ```

   The session appears in the dashboard. `/starchoir status`, `/starchoir connect`
   and `/starchoir disconnect` manage its connection.

6. Optional: to launch sessions from the dashboard, set
   `STARCHOIR_LAUNCH_SESSIONS=on` on the coordinator. Claude Code, Codex, Gemini
   CLI, Mistral Vibe and Antigravity are offered on every machine whose launcher finds
   `claude`, `codex`, `gemini`, `vibe-acp` or `agy` on its `PATH`, next to its Node.js or in
   `~/.local/bin`. See [harnesses](docs/harnesses.md).

7. Optional: connect OpenClaw with the `@starsong/starchoir-openclaw` plugin; see
   [its setup](packages/openclaw-extension/README.md).

Live content sharing is on by default: connected sessions stream user and
assistant text and tool activity to the dashboard. Set `STARCHOIR_CONTENT=off` on
an agent machine to share metadata only. Read
[docs/threat-model.md](docs/threat-model.md) before using Starchoir on sensitive
work.

## Security model

The coordinator binds to `127.0.0.1` by default. Remote access goes through an
HTTPS reverse proxy on the same host, Tailscale Serve being the recommended one.
Listening on another address requires `--host <ip>` together with
`--dangerously-expose-to-network` and prints a warning on every start. The
dashboard requires the host configured in `STARCHOIR_ORIGIN`. An optional
`STARCHOIR_VOICE_ORIGIN` serves only machine traffic. Browsers sign in with a
generated admin token and receive a Secure, HttpOnly session cookie; there is
one administrative principal. Each machine enrolls by token or dashboard
approval and authenticates with its own Ed25519 key. You can revoke it at any
time. Dashboard control lets agents act with their host user's permissions,
so treat dashboard access like
shell access to every enrolled machine. Details and residual risks are in
[docs/threat-model.md](docs/threat-model.md). To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Scope

Starchoir does not replace the agents' own terminal interfaces, adopt sessions
that have not loaded its extension or bridge, offer multi-user tenancy or
public Internet access, provide remote shell or file browsing outside the
agents' normal tools, or synchronize transcripts to a cloud service.

## Documentation

The documentation is at [starchoir.com/docs](https://starchoir.com/docs/), built
from [docs/](docs/README.md):

- [Getting started](docs/getting-started.md), [remote access](docs/remote-access.md)
  and [running as a service](docs/service.md).
- [Enrolling machines](docs/machines.md), [launching sessions](docs/launching.md)
  and [harnesses](docs/harnesses.md).
- [The dashboard](docs/dashboard.md), [working with sessions](docs/sessions.md),
  [threads and handoffs](docs/threads.md), [files and secrets](docs/files.md),
  [workflows, goals and wake-ups](docs/workflows.md) and [channels](docs/channels.md).
- [Security model](docs/security.md) and [threat model](docs/threat-model.md).
- Reference: [command line](docs/cli.md), [environment variables](docs/environment.md),
  [files and directories](docs/state.md), [preview layouts](docs/preview-layouts.md)
  and [protocol](docs/protocol.md).
- [Upgrading](docs/upgrading.md) and [backup and recovery](docs/backup.md).
- Packages: [Pi agent](packages/pi-extension/README.md),
  [coordinator](apps/coordinator/README.md),
  [OpenClaw plugin](packages/openclaw-extension/README.md),
  [coordinator link](packages/coordinator-link/README.md),
  [mail broker](packages/mail-broker/README.md).
- [Changelog](CHANGELOG.md).

## Development

```sh
npm ci
npm run build
npm run typecheck
npm test
npm run check:package
node apps/coordinator/dist/cli.js serve
```

The build depends on `@starsong/agentic-toolkit`, which is not public yet, so
`npm ci` in a public clone cannot fetch it. The published npm packages bundle the
parts they need and install without it.

The checkout's CLI serves `apps/web/dist`. [CONTRIBUTING.md](CONTRIBUTING.md)
describes the repository layout, test practice and commit style;
[running from source](docs/upgrading.md#running-from-source)
covers enrollment and deployment from a checkout.

## License

Starchoir is free software under the [GNU Affero General Public License v3.0 or later](LICENSE). If you run a modified version as a network service, the AGPL requires you to offer its source to that service's users.

Bundled third-party components keep their own licenses: [KiCanvas](apps/web/public/assets/kicanvas-LICENSE.md) for KiCad previews, and the PDF.js standard fonts (Foxit and Liberation licenses, copied next to the fonts at build time).
