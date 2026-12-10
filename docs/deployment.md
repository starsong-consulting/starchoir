# Deployment and operations

This guide installs the coordinator from npm, publishes it over HTTPS, enrolls
machines and covers operation, upgrades and recovery. The templates in
[`deploy/`](../deploy) are examples; nothing in the packages installs services,
edits Pi user settings or changes Tailscale.

Use Node 24+ (built-in `node:sqlite`). Only one coordinator may use a state
directory. Run it as an unprivileged user where practical.

For session-owned Pi job and subscription counts, see the [optional owner adapter installation instructions](../integrations/background-activity/README.md#owner-installation-and-verification).

## Access model

The coordinator's HTTP server binds to `127.0.0.1` on `STARCHOIR_PORT`
(default 8787). Nothing on the LAN or the Internet can reach it directly, so
the way in from another device is through a reverse proxy running on the same
host. To listen elsewhere, see [Listening beyond loopback](#listening-beyond-loopback).

That proxy terminates HTTPS and forwards requests to `http://127.0.0.1:8787`.
Browsers need HTTPS because the session cookie is always `Secure`, and agents on
other machines refuse plain HTTP for any non-loopback coordinator URL. The proxy
also decides who can reach the dashboard at the network level; the coordinator
still requires its own credentials (the admin token for browsers, Ed25519
machine keys for agents) for every request.

`STARCHOIR_ORIGIN` must be the exact public origin that browsers and agents use,
for example `https://coordinator.example.ts.net`, without a path, query or
credentials. The coordinator rejects any request whose `Host` header differs
from that origin's host, which protects the loopback listener against DNS
rebinding. Browser mutations must also carry a matching `Origin`, and the agent
endpoints (`POST /api/enroll`, WebSocket `/agent`) reject requests that carry a
browser `Origin` at all. A proxy in front of the coordinator therefore has to
pass `Host` and `Origin` through unchanged. The coordinator does not trust
`X-Forwarded-*` or proxy identity headers.

`STARCHOIR_LOCAL_AGENT_ORIGIN` optionally adds `http://127.0.0.1:<port>` as a
second accepted `Host` for agents on the coordinator host itself, for setups
where such an agent cannot reach the public origin. It applies to enrollment and
the agent WebSocket only. See [optional local agent connection](#optional-local-agent-connection).

The [threat model](threat-model.md) describes what this protects and what it
leaves to the operator.

## Install the coordinator

```sh
npm install -g @starsong/starchoir
starchoir --help
```

The package ships the coordinator, the built dashboard and the native harness
host. `starchoir start` and `starchoir serve` start the server; the other commands manage machines and
channels against the same state directory:

| Command | Purpose |
| --- | --- |
| `starchoir start` | Run the coordinator in a terminal: on first start show the admin token once, then open the dashboard |
| `starchoir serve` | Run the coordinator without opening a browser or showing the token (for services) |
| `--host <ip> --dangerously-expose-to-network` | With `start` or `serve`: listen on `<ip>` instead of 127.0.0.1 |
| `starchoir enroll-token <output-file>` | Write a one-time machine enrollment token, valid for 10 minutes |
| `starchoir machines` | List enrolled machines |
| `starchoir revoke <machine-id>` | Revoke an enrolled machine |
| `starchoir channels` | List channels |
| `starchoir channel-save <json>` | Create or update a channel |
| `starchoir channel-delete <channel>` | Delete a channel with its events and sources |
| `starchoir channel-token <channel> <source> <alertmanager\|generic> <output-file>` | Create a webhook source and write its token |

On first start the coordinator creates `~/.local/state/starchoir/` (mode 0700)
with its SQLite database and a generated `admin-token` (mode 0600). `starchoir
start` prints that token once, only on the start that created it and only to an
interactive terminal, then opens `STARCHOIR_ORIGIN` (default
`http://localhost:8787`) with `xdg-open` or `open`. Later starts print the file
path instead. `serve` never prints the token, so service logs do not contain it.

## Publish with Tailscale (recommended)

[Tailscale Serve](https://tailscale.com/kb/1312/serve) provides HTTPS with a
valid certificate for the machine's tailnet name, forwards `Host` and `Origin`
unchanged, and limits access to devices in your tailnet. Use Serve, not Funnel:
Funnel publishes the service to the Internet.

1. Find the host's tailnet name (in the Tailscale admin console, or
   `Self.DNSName` in `tailscale status --json`) and set the origin in the
   coordinator's environment, for example
   `STARCHOIR_ORIGIN=https://coordinator.example.ts.net`. Use your actual name,
   not this placeholder.
2. Start the coordinator with that environment, either in a terminal
   (`STARCHOIR_ORIGIN=https://coordinator.example.ts.net starchoir start`) or as a
   [service](#run-as-a-service). If the first start happens as a service, read
   the token from the file as described in step 5.
3. Publish the loopback port:

   ```sh
   tailscale serve --bg --https=443 http://127.0.0.1:8787
   tailscale serve status
   ```

4. Restrict who can reach it. Configure tailnet ACLs or grants so that only
   your administrative identity can reach the coordinator's HTTPS port. A
   conceptual grant:

   ```json
   {"src":["YOUR_USER@example.com"],"dst":["tag:starchoir"],"ip":["tcp:443"]}
   ```

   Merge it into your existing tailnet policy, define tag ownership and review
   other grants; this snippet alone does not remove broader existing access.
   Agent machines also need to reach port 443 on the coordinator.
5. Open the origin in a browser and sign in with the admin token: the one
   `starchoir start` showed, or `~/.local/state/starchoir/admin-token` read in a
   local editor outside any agent session, pasted into the login form. Never put it into an agent prompt
   or tool, a URL, a shell argument or a project file. Browser credentials stay
   in an HttpOnly cookie, not local storage.

Do not publish via Funnel or open router ports. Loopback access still requires
application authentication. Do not trust supplied
Tailscale identity or `X-Forwarded-*` headers for application authorization.

## Listening beyond loopback

`starchoir serve --host <ip> --dangerously-expose-to-network` listens on another
IP address, for example `0.0.0.0` in a container whose proxy runs elsewhere.
Without the second flag a non-loopback `--host` is refused, and with it every
start prints a warning. Everything that reaches the port can attempt to sign in,
redeem a leaked enrollment token and open agent connections, and the hop to the
coordinator is plain HTTP, so cookies and frames cross that network unencrypted.
Browsers and agents still need the HTTPS `STARCHOIR_ORIGIN`: the session cookie
is `Secure` and agents refuse plain HTTP for non-loopback URLs. Only use this
when the proxy cannot run on the same host, keep the port firewalled to that
proxy, and prefer a private container network. Tailscale Serve in front of a
loopback listener remains the recommended setup.

## Other reverse proxies (advanced)

Any HTTPS reverse proxy on the coordinator host can take the place of Tailscale
Serve if it meets the same requirements:

- It terminates TLS with a certificate browsers and agents trust, and forwards
  to `http://127.0.0.1:<STARCHOIR_PORT>`.
- It passes the `Host` header unchanged, so it equals the host of
  `STARCHOIR_ORIGIN`, and passes the browser's `Origin` header unchanged. It must
  not add an `Origin` header to requests that lack one.
- It supports WebSocket upgrades on `/agent`.
- It does not log request bodies or headers. Requests carry prompts, file
  contents, enrollment tokens and session cookies.
- Access is restricted at the network level to the administrator and enrolled
  machines, for example with a VPN or an IP allowlist.

The threat model assumes a single administrator on a private network. Starchoir
makes no safety claim for exposure to the public Internet, and global request
budgets let any peer that can reach the proxy deny service.

## Run as a service

The coordinator takes its configuration from environment variables, so a
service manager only needs the right environment. Both templates run the
npm-installed `starchoir` bin with an absolute Node path, since service managers
do not load your shell's `PATH`. Find the paths with `command -v node` and
`npm prefix -g` (the bin is in its `bin/` directory). The bin links to the
package's `dist/cli.js`, which can be used directly instead.

On Linux, copy [`deploy/starchoir.service`](../deploy/starchoir.service) to
`~/.config/systemd/user/starchoir.service`, replace the placeholders, then:

```sh
systemctl --user daemon-reload
systemctl --user enable --now starchoir
loginctl enable-linger "$USER"   # keep user services running after logout
```

The unit sets `UMask=0077`, `NoNewPrivileges=true` and `PrivateTmp=true`, and
uses `KillMode=process` so that sessions launched in tmux survive a service
restart (see [tmux session launching](#optional-tmux-session-launching)).
`Restart=no` is deliberate: an unclean exit leaves a fail-closed `server.lock`
that should be inspected before restarting (see [graceful restart](#retention-backup-and-recovery)).

On macOS, copy [`deploy/net.example.starchoir.plist`](../deploy/net.example.starchoir.plist)
to `~/Library/LaunchAgents/`, replace the placeholders and load it with
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/net.example.starchoir.plist`.

## Enroll machines and install the agent

Every machine that runs agent sessions gets its own Ed25519 identity. Enrollment
uses a one-time token that expires after ten minutes.

1. On the coordinator host, write a token into a private directory. The parent
   directory must be owned by you with mode 0700:

   ```sh
   starchoir enroll-token ~/.local/state/starchoir/enrollment-token
   ```

2. Transfer the file over an authenticated channel (for example SSH) into a
   mode-0700 directory on the agent machine, keeping the file at mode 0600:

   ```sh
   mkdir -m 0700 -p ~/.starchoir-enroll
   ```

3. On the agent machine, in a terminal outside Pi, enroll with the public
   origin and a label for the machine:

   ```sh
   npx -p @starsong/starchoir-agent starchoir-enroll https://coordinator.example.ts.net ~/.starchoir-enroll/enrollment-token my-laptop
   ```

   The machine key and configuration are written to
   `~/.local/state/starchoir-agent/` (mode 0700). Delete the consumed token file.
4. Install the Pi extension and start Pi normally, or `/reload` a running TUI:

   ```sh
   pi install npm:@starsong/starchoir-agent
   ```

   On a machine that should only host sessions the dashboard starts, without Pi,
   run the [standalone launcher](#optional-native-sessions) instead.

Each independently started Pi TUI appears separately in the dashboard.
`/starchoir status|connect|disconnect|reconnect` manages the session's own
connection. The [agent package README](../packages/pi-extension/README.md)
describes what the extension shares and which tools it adds.

List and revoke machines with `starchoir machines` and `starchoir revoke <machine-id>`.
Revocation is enforced within one second.

Native Claude Code, Codex, Gemini CLI and Antigravity sessions are launched by
the native host shipped in both packages; see [native sessions](#optional-native-sessions).
OpenClaw connects through its own plugin, `@starsong/starchoir-openclaw`; see
[its setup](../packages/openclaw-extension/README.md).

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| STARCHOIR_ORIGIN | http://localhost:8787 | Exact browser/coordinator origin, no path/query/credentials |
| STARCHOIR_PORT | 8787 | Port; the listener is 127.0.0.1 unless `--host` and `--dangerously-expose-to-network` are given |
| STARCHOIR_LOCAL_AGENT_ORIGIN | Disabled | Optional HTTP literal 127.0.0.1 origin at the listening port, for local agents only |
| STARCHOIR_STATE_DIR | ~/.local/state/starchoir | Server SQLite, admin-token, single-server lock |
| STARCHOIR_WEB_DIR | Packaged web build; apps/web/dist in a checkout | Built web assets, relative to process cwd unless absolute |
| STARCHOIR_LAUNCH_SESSIONS | Coordinator: disabled; agent: enabled on POSIX | Set coordinator to `on` for administrator launches/resumes; set agent to `off` to disable remote tmux resume |
| STARCHOIR_LOCAL_LAUNCH_SESSIONS | enabled | Set coordinator to `off` to require connected-machine launchers without disabling remote launch/resume/migration |
| STARCHOIR_PI_EXECUTABLE | pi | Pi executable name or absolute path for launches (not a command string) |
| STARCHOIR_TMUX_EXECUTABLE | tmux | tmux executable name or absolute path |
| STARCHOIR_CCRIDER_DB | ~/.config/ccrider/sessions.db | [ccrider](https://github.com/neilberkman/ccrider) index searched as full harness history when the file exists; empty disables |
| STARCHOIR_CCRIDER_BIN | ccrider | ccrider executable; the coordinator runs `ccrider sync` at idle priority every 30 minutes and on a search when no sync started in the last 10 minutes; results merge with the coordinator's own retained history |
| STARCHOIR_AGENT_DIR | ~/.local/state/starchoir-agent | Agent machine.json/key and ledger.sqlite |
| STARCHOIR_CONTENT | Enabled | Agent-side live content sharing; set to `off` for metadata only |
| STARCHOIR_CLAUDE_BIN, STARCHOIR_CODEX_BIN, STARCHOIR_GEMINI_BIN, STARCHOIR_AGY_BIN | Found on PATH | Launcher-side absolute path overriding where a [native harness](#optional-native-sessions) CLI is found |

Variables from before the rename (`PI_REMOTE_*`, `PIRC_*`) still apply when the
`STARCHOIR_*` variable of the same name is unset.

All state directories must be user-owned 0700 and files 0600. Do not store state
inside repositories, Pi session trees or synced directories. Fix permissions before
starting, rather than making the service accept insecure files.
Port/origin must agree; Host validation uses the exact configured public host/port.
Reverse proxies must preserve that Host and browser Origin.

The cookie is always Secure, including local development. Browsers commonly permit
Secure cookies on `http://localhost`; if yours does not, use the HTTPS origin,
not a cookie-security downgrade. Plain HTTP is rejected for non-loopback agent URLs.
No Vite development server/proxy is required: build once, serve from Node.

## Optional local agent connection

If Pi runs alongside the coordinator but cannot reach its public HTTPS origin
(for example, a mirrored-network guest cannot hairpin through its host's Serve
endpoint), explicitly opt in on the coordinator:

```sh
STARCHOIR_ORIGIN=https://coordinator.example.ts.net
STARCHOIR_LOCAL_AGENT_ORIGIN=http://127.0.0.1:8787
```

Add these to the service environment and restart. Keep the existing public
origin. The local origin must be bare HTTP with literal `127.0.0.1` and the same
port as `STARCHOIR_PORT` (8787 by default). DNS aliases including `localhost`,
alternative IP spellings, IPv6 (the listener is IPv4-only), LAN addresses,
paths, queries and credentials are rejected.

Only `POST /api/enroll` and WebSocket `/agent` accept the additional Host, and
only without an Origin header. Enrollment tokens and Ed25519 authentication are
still required. This does not enable local browser login, inventory, controls or
static assets under that Host, nor relax public browser Origin or cookie rules.
Continue opening the configured public HTTPS origin in your browser. This option
is off by default; it adds no listener or proxy and changes no remote TLS policy.

Create and transfer a one-time enrollment file as above. On the **same host as the
coordinator**, in a separate terminal outside Pi, set `ENROLLMENT_FILE` to the
protected file's absolute path and run:

```sh
npx -p @starsong/starchoir-agent starchoir-enroll http://127.0.0.1:8787 "$ENROLLMENT_FILE" 'Local machine'
pi install npm:@starsong/starchoir-agent
```

Use your configured port if different. Delete the consumed token file, then start
Pi normally or `/reload` its original TUI. The enrollment origin is saved in the
user-local agent configuration and used for subsequent connections. Other hosts
must still enroll and connect through the public HTTPS origin; their loopback
address does not reach this coordinator. Never copy keys into a project or Pi.

## Optional tmux session launching

Set `STARCHOIR_LAUNCH_SESSIONS=on` in the coordinator environment to enable
the **+** (New session) control beside the sidebar search. Enter an existing
absolute working directory, `~`, or `~/path` and select **Start in tmux**.
Choose the coordinator host or an available enrolled machine in **Start on**.
The form remembers the last accepted launch's host and path on this device and
uses `~` when no directory is remembered. An unavailable remembered host stays
selected until you reconnect it or choose another host. An optional session name
is passed as literal `pi --name` arguments. Named remote launches require an agent
advertising `namedLaunchSessions`; unnamed launches remain compatible with older agents.
Home syntax resolves on that launcher, without shell expansion. Connected-machine
launching requires a current opted-in Pi client; an unavailable target is never
rerouted to the coordinator. No destination directory is created.
The **Recent paths** picker retains the ten most recently confirmed local launch
directories in the private coordinator database, deduplicated by resolved path.

Install tmux and Pi for that user, enroll the local machine, and install the
agent package (`pi install npm:@starsong/starchoir-agent`) for that user before launching. Set
`STARCHOIR_PI_EXECUTABLE` to an absolute path if Pi is not on the service PATH.
When its extension connects with the matching launch ID, the dashboard puts the
new conversation first with a colored New marker until selected. The launch overlay
closes as soon as the launch request is accepted; uncertain responses leave it open.
When the new conversation connects, search and a machine filter hiding it clear.
The current conversation and draft stay selected, and the desktop sidebar stays open. Empty new conversations sort by
their creation time. tmux accepting the launch does not prove that Pi started
successfully or connected. Project trust or
login dialogs may require attaching locally. No initial prompt is sent.

The response includes a generated tmux session name and an attach command:
`tmux attach -t starchoir-<request-uuid>`. Sessions use the user's default tmux
server and remain alive when the coordinator stops. The coordinator does not
kill them. For systemd deployments, set `KillMode=process`: the default
`control-group` shutdown kills a tmux server and its Pi processes if that server
was created by the coordinator service. Set `PrivateTmp=false` when using the
user's normal tmux socket so local terminals can attach. These settings keep
launched processes outside service shutdown cleanup; operators manage their
lifetime through tmux. tmux needs a compatible POSIX host; command arguments are passed
without shell interpolation. PATH and configured `STARCHOIR_AGENT_DIR`,
`STARCHOIR_CONTENT`, `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR` and
`STARCHOIR_LAUNCH_SESSIONS` are supplied to each new session;
`STARCHOIR_LAUNCH_ID` identifies the request, and `STARCHOIR_LAUNCH_SESSION` starts
empty so the extension can bind it to the first conversation. These are correlation
identifiers, not credentials. Other environment values follow tmux's server environment. Review that environment,
service restrictions (including PrivateTmp), Pi extensions and project trust.

Launch requests have durable IDs and are not automatically retried. Repeating the
same ID and directory returns its recorded outcome, not another process. A launch
error or interrupted coordinator leaves an uncertain outcome: inspect tmux before
starting another session. The dashboard reuses its request ID after a network
error. Reopening **New session** after an accepted launch starts a fresh form with
the remembered host and path and an empty name. Reloading the browser loses that ID; check tmux before resubmitting. Launch audit stores a
request hash, generated tmux name, status and time; the separate recent-path
list stores resolved directories for the picker.
Audit records expire after 90 days. Limits are five new requests per minute and 10,000
retained requests. Launching is disabled by default because it grants the admin
process-start authority and loads resources from the chosen directory.

### Coordinator-only deployments

The coordinator can run in a dedicated container anywhere reachable by its agents
and browser over Tailscale. It needs Node 24+, the `@starsong/starchoir` package
and persistent private state, but no local Pi installation, tmux or
agent credential. Keep the HTTP listener on loopback and publish HTTPS only through
Tailscale Serve or an equivalent proxy; do not expose a public port or configure Funnel.

Set `STARCHOIR_LAUNCH_SESSIONS=on` and `STARCHOIR_LOCAL_LAUNCH_SESSIONS=off`.
Connected-machine launching, resuming and migration remain available. Inventory
reports `localLaunchSessions: false`; the dashboard requires a connected destination
instead of offering a container-local terminal. A launch without `machine` is denied.
Filesystem and process controls operate on connected Pi hosts, not in the container.

Move private state using a SQLite online backup or with the service stopped; include
`admin-token` and `push-vapid.json`. Preserve ownership and modes. Never start two
coordinators against the same live state or replay interrupted commands/migrations.
Agent URLs must point to the destination; local loopback relays can preserve existing
local URLs. Enrolled identities survive when the coordinator database and credentials
are preserved. Browser cookies and push registrations are origin-scoped.

### Resume ended conversations

The offline conversation panel offers **Resume now** when launching is enabled
and the original machine has a reachable launcher. The coordinator can launch its
own enrolled identity directly; other machines require another connected Pi client
with `resumeSessions` support. Reload a client with the current extension to advertise
that capability. The launcher may be working; resuming does not send it a prompt or
change its conversation. Set `STARCHOIR_LAUNCH_SESSIONS=off` on a Pi host to opt out.
Install tmux and Pi on the launcher's PATH, or set its executable overrides above.

The request uses the persisted working directory and conversation ID, never arbitrary
browser-supplied commands. Pi starts with `--session <id>`. Default session storage
and `PI_CODING_AGENT_SESSION_DIR` are supported; per-terminal `--session-dir` settings
may require the manual command with the original storage configuration. Confirm the
original process exited before launching: offline can also mean disconnected.
Connected runtimes for the same conversation block resume, and a stable tmux name
prevents simultaneous resumes from creating duplicate tmux sessions. Names are
derived from the session name or directory plus a stable identifier; the dashboard
shows the exact attach command for that machine.

Remote dispatch has durable coordinator and agent intent records. Acceptance is not
successful startup; the agent reports tmux acceptance and the dashboard follows the
exact launch ID when Pi connects. Interrupted dispatch remains uncertain and is not
rerouted or resent to another client. With no connected client, the machine remains
enrolled but cannot be started remotely; the panel explains this and retains manual
instructions. No SSH access, process adoption or server-side offline queue is used.

## Operator validation checklist

- Verify `ss -ltnp` (Linux) or `lsof -nP -iTCP -sTCP:LISTEN` (macOS) shows only
  `127.0.0.1:8787`, and a separate LAN client cannot connect to the host's LAN IP.
- Verify HTTPS through the proxy, Host forwarding, secure-cookie login/logout and
  access denial from an identity or network that should not reach it. Never use real credentials in agent logs.
- Start two real Pi TUIs on separate enrolled machines and verify list/filter,
  idle prompt, busy steer/follow-up, local user-dialog ownership and confirmed abort.
- Interrupt the network/reload/switch/fork; verify stale controls disable and the
  old runtime cannot receive new commands. Inspect original TUIs for uncertain work.
- Revoke a machine; ensure its active sessions disconnect and it cannot reauthenticate.

Automated tests cover simulated flows and a real isolated Pi TUI with a fixture
provider. They **do not establish cross-machine or tailnet behavior**.

## Retention, backup and recovery

Offline inventory 30 days; command/audit metadata 90 days; activity memory-only.
Live conversation content is memory-only except for a bounded display tail: the last
30 entries per conversation lineage (machine + Pi session) persist in the
coordinator's SQLite and are shown while a session is offline; media previews are
never persisted. Full limits/ledger retention are in
[protocol.md](protocol.md). These are logical
retention windows, not forensic erasure guarantees. Pruning is automatic, once a
minute. At capacity, new registrations/commands reject; investigate before deleting.
Revoked machine identities remain registered (max 100); re-enrollment creates a new
identity. To reclaim old machine rows, stop the server, back up, and use a local
SQLite maintenance tool only after confirming there are no affected live sessions.

**Backup:** stop the coordinator cleanly, then copy its entire protected state
directory to an encrypted 0700 backup location. Do not copy only the main SQLite
file while WAL is active. A SQLite-aware online backup tool is an alternative.
Backups include a reusable admin credential and metadata, so restrict access and
expire backups separately. Agent keys/ledgers should not be copied between machines.

**Graceful restart:** browser logins survive (they are stored server-side and expire on schedule), inventory starts offline, pending
commands become uncertain. Agents reconnect with live runtime UUIDs; nothing is
redelivered. Shutdown stops accepting connections first, disconnects agents and
cancels migration waits before draining background jobs in parallel. Remaining HTTP
connections, including incomplete requests, are destroyed after one second. The
service's 15-second stop budget covers the bounded push and launch jobs. A clean
shutdown logs completion and removes `server.lock/`, which prevents concurrent
server recovery against the same DB.
After an unclean crash, confirm no coordinator process is alive, then remove only
that empty lock directory before restarting. Do not automatically delete locks.
An initialization error may also leave the lock intentionally; repair before removal.

**Uncertain command:** inspect the original TUI/session/tools. Do not remove ledger
records or ask the server to replay. If a new action is needed, submit it deliberately
with a new ID after determining whether earlier effects occurred. Abort is best effort,
not rollback. Clock skew can reject expired commands: synchronize machine clocks.

**Restore/rollback:** stop every affected Pi TUI/extension before restoring an older
coordinator or ledger backup. Restart/reload all affected extensions to generate new
runtime UUIDs, rotate/revoke credentials as appropriate, and inspect uncertain effects.
Do not reconnect a still-live runtime to rolled-back sequence counters/ledgers.
Database format v1 has no downgrade/migration tooling beyond initial schema creation.
See [upgrading](#upgrading).

**Agent disk/persistence failure:** remote controls fail closed: a command the
agent could not durably record is reported as `uncertain` and the connection stays
up. Inspect permissions, free space and original Pi effects. Shutdown all local
Pi runtimes before ledger repair/reset; re-enroll if the machine key is compromised.
The enrollment CLI writes `pending-key.pem` before redemption; if response/config
persistence fails, revoke the possibly orphaned machine (inspect local `machines`),
remove pending key after inspection and use a fresh token. Tokens are not reusable.

**Rotate admin:** stop server, remove the protected admin-token file, restart to
create a fresh credential. Restart invalidates all browser sessions. Do not expose
new/old credentials in command output, logs, Pi tools, docs or shell arguments.
**Rotate machine:** revoke old UUID via CLI, disconnect/reload all affected TUIs,
remove old machine.json outside Pi, issue new enrollment token and re-enroll.
**Incident:** stop the proxy or service if necessary, revoke credentials, inspect original
Pi processes and tool effects, preserve protected metadata for local investigation,
rotate exposed secrets, then resume only after addressing the compromised boundary.

## Optional native sessions

Claude Code, Codex, Gemini CLI and Antigravity sessions run under the native
host (`native-host.js`), a bridge that a launcher starts in tmux. A launcher is
either the coordinator itself (for its own host), the standalone launcher
(`starchoir-launcher` from `@starsong/starchoir-agent`), or a connected Pi agent
with launching enabled. Both npm packages ship `native-host.js` next to their entry
points. Another machine needs the agent package enrolled there and either the
standalone launcher running or a Pi TUI connected; Pi itself is optional.

To run the launcher, enroll the machine, install tmux and the agent package
(`npm install -g @starsong/starchoir-agent`), set the harness variables below in
its environment and start `starchoir-launcher`, for example with
[`deploy/starchoir-launcher.service`](../deploy/starchoir-launcher.service). It
connects with the machine's identity, is hidden from the session list, and
accepts only launch and resume requests. Pi launches through it still need Pi
installed on that machine.

Pi remains the default New Session target. A launcher offers each harness whose
CLI it finds: `claude`, `codex`, `gemini` or `agy` on its `PATH`, in the directory
of the Node.js running it, or in `~/.local/bin`. Relative `PATH` entries are
ignored. `STARCHOIR_CLAUDE_BIN`, `STARCHOIR_CODEX_BIN`, `STARCHOIR_GEMINI_BIN` and
`STARCHOIR_AGY_BIN` replace the lookup with an absolute path, for example to pick
one of several installations. Enable session launching as for Pi. Restart the
coordinator or launcher, or reload the launching extension, after installing or
removing a CLI. The browser selects a harness, never a binary or command line.
Uninstalling the CLI, or pointing the variable at a missing file, withdraws it.

Each native session runs its own stdio bridge in tmux as the enrolling user.
Configure the native provider locally. Codex uses app-server with a read-only
sandbox and defaults to on-request approval by the user. The optional
[conversation approval picker](protocol.md#conversation-approval-modes) can route
escalations to native auto-review or disable prompts. In manual mode only an exact command for the active turn in
the launch directory can request a one-time sandbox escape. Disconnect, timeout
and unsupported permission requests grant nothing. Only enable trusted CLIs,
local configuration and projects; tool execution uses the host account.

With a queue-capable bridge, Prompt and Follow-up can be submitted while working
or waiting for permission. The browser saves them in order for the next turns;
keep the dashboard open or reopen it to dispatch unsent messages. Codex Steer
addresses the displayed active turn. Antigravity ACP 1.5.16 has no advertised
steering capability and rejects `session/steer`; use Follow-up for a new turn.
Neither sending mode answers a permission request. Abort is a separate action.
Upgrade the coordinator before starting new bridges. Existing bridges without
queue support continue to offer idle-only Prompt. Rename, model selection
and supported thinking levels are available; model and thinking changes wait
for idle. Extension reload, compaction, history tree navigation and process
restart are Pi controls. `STARCHOIR_CONTENT=off` disables transcript sharing and
dashboard permission prompts. The native thread ID, scoped by harness and
machine, identifies the conversation; Resume uses that ID, not the last active
thread. While the bridge is running, it reconnects to the coordinator and republishes
bounded live content. Resume starts a new bridge for the recorded conversation
after the original process exits. Codex does not import earlier transcript
rows from its resume response. A launched tmux process is not confirmation of a native prompt. Check
uncertain delivery rather than submitting the same work again.

### Claude Code

1. Enable `STARCHOIR_LAUNCH_SESSIONS=on` on the coordinator. Use an enrolled
   POSIX launch host with tmux and a current Starchoir package on its
   launcher. For a remote host, run the standalone launcher or keep an updated
   launch-capable Pi client connected.
2. As the tmux user, in the environment the bridge will actually inherit,
   run `/absolute/path/to/claude auth status --json`. It must report
   `loggedIn: true`. Configure credentials with the official CLI on that host;
   do not put keys in Starchoir, launch arguments, or dashboard prompts.
3. Make sure the local coordinator, the remote standalone launcher or the remote
   Pi client finds `claude` as described above, or set
   `STARCHOIR_CLAUDE_BIN=/absolute/path/to/claude` in its environment, and restart
   that process. Use a trusted executable, CLI configuration and project
   directory. Starchoir does not install Claude Code.
4. Select **New session**, the machine, **Harness > Claude Code**, and the
   working directory. Pi remains the default. A tmux launch receipt confirms
   process creation; wait for the bridge to connect. If it does not, check auth
   status in tmux, CLI version and launch configuration on that host.

**Dashboard provider login.** In **Settings > Provider login**, select an enrolled
launch host, then a credential store and provider. The coordinator account also
offers Pi login independently of native launch permissions. Inventory and status
checks never start sign-in. An authenticated administrator must explicitly start
each attempt. Updated launchers discover executable native CLIs in absolute
`PATH` directories, the Node executable directory and `~/.local/bin`; optional absolute executable overrides
still apply. Discovery for login does not enable session launching.

Starchoir resolves the installed Pi coding-agent runtime (including Pi's managed
installation) and lists its built-in OAuth providers. Pi 1.6.0 lists Anthropic,
GitHub Copilot, Kimi Code, Meta, OpenAI, OpenAI Codex, OpenRouter, Radius and
xAI. The selected host runs Pi's OAuth callbacks and saves credentials in Pi's
normal store. Choose the offered method; for a remote host prefer device code
or copy-code when available. Other flows can ask for the final redirect URL.
Masked responses go only to that prompt. A saved Pi credential is not a check
of its expiry or a login to a native CLI.

Native login uses the launcher's regular user, home and CLI credential store:

- Claude Code: `auth status --json` and `auth login --claudeai` (hosted manual response).
- Codex: `login status` and `login --device-auth` (OpenAI verification URL and code).
- Antigravity: `acp --login` prints a Google sign-in URL and reads an authorization code.
- Gemini CLI: ACP `initialize` and `authenticate` (`oauth-personal`) with browser opening suppressed. Its manual Google prompt reads the hosted authorization code. No agent session is created.

The Google adapters do not claim account status before sign-in. A web login
can affect all sessions sharing that account. Only bounded provider prompts
are relayed, not a shell, terminal transcript or token response. Attempts are
browser- and launcher-bound and expire after ten minutes. Do not enable
body/frame tracing on login routes or their agent connections.

Claude Code 2.1.265, checked with an isolated home and a no-op opener, gives
the automatic opener an authorization URL with a loopback redirect. Its **printed**
link instead uses the hosted manual callback, with a line-oriented `code#state`
response on stdin. This matches the [official authentication instructions](https://code.claude.com/docs/en/authentication).
Starchoir accepts only the recognized manual link and prompt. If your CLI or
organization uses a different flow, Starchoir reports the missing manual prompt. A browser on another machine cannot deliver a localhost
redirect to the launcher. Paste only the one-time Claude response in its field.

The bridge uses [Claude Code's CLI](https://code.claude.com/docs/en/cli-reference)
with print mode, stream-json on stdin/stdout, partial messages and user-message
acknowledgments. The protocol was checked with official CLI 2.1.332. Older CLIs
without the required switches or `initialize` permission-mode readback are not
supported. A new bridge chooses a UUID using `--session-id`. **Resume** on a
stopped `claude:<uuid>` passes only that UUID to `--resume` in the recorded
working directory. Claude must have retained the thread (an unused session may
have no saved conversation). Resume does not import past messages into Starchoir.
Reconnecting a live bridge republishes its captured rows without sending input.

Prompt and Follow-up start separate turns. An `invoked` receipt means Claude
echoed the submitted UUID and user text; it does not mean the turn succeeded. If the
acknowledgment is lost, check the conversation before sending anything else.
Interrupt waits for a CLI control response. Streamed text, paged long replies,
short tool previews, Starchoir rename and idle End are supported.

**Conversation settings.** On CLI 2.1.265, `initialize.models` supplies the
account's selectable model aliases (including its default) and per-model effort
levels. Open the model picker to see the resolved running model. Idle changes
use `set_model` and `apply_flag_settings` and read back `get_settings.applied`.
Model/effort selections made during work wait in the dashboard until idle.
Only explicit choices are saved in the launcher's private Starchoir ledger for the
machine and exact conversation UUID. No Claude settings file is edited.

**Usage.** The top usage control shows the CLI's 5-hour and weekly account
windows, with resets if reported (`get_usage`, or the last `rate_limit_event`).
Missing values stay unknown. The session section uses the latest `modelUsage`
and `total_cost_usd` for the current CLI run, including tools' model calls;
these are cumulative readings, not charges or per-turn increments. Context uses
the last main assistant call's input plus cache tokens and its model's reported
window; it is separate from the session totals and the account limits.

**Other controls.** Claude does not expose a selectable context budget here;
choose an offered long-context model instead. The bridge does not implement
steering into a running turn, terminal dialogs/AskUserQuestion or interactive
plan approval, slash commands/compaction, tree navigation, history backfill,
file transfer, or Pi extension maintenance. Follow-up queues
and Abort remain available.

**Starchoir tools.** Every launch and exact resume gets a fresh private stdio MCP
configuration (`--strict-mcp-config --mcp-config <temporary-file>`). The
appended orientation describes the enabled tool families without adding a user
turn. The CLI uses its normal tool permission policy. The server dispatches
only during acknowledged turns to the same host handlers as the other native
harnesses; enrollment credentials stay in the bridge. This Starchoir run excludes
unrelated user/project MCP configurations and does not edit them.

- `conversation_record` accesses the current conversation's coordinator records.
- The four [source queries](protocol.md#handoff-transcript-queries) read only
  the snapshot selected for a supported handoff. No archive path or source ID
  can be supplied by the tool caller.
- [Native messaging](#messaging-in-native-sessions) adds Starchoir peer tools and
  local Intercom independently, according to launcher opt-ins on this run.

Unlike agy, Claude has no host `export_folder` handler or Starchoir managed-read
approval mode. Pi's `remote_history`, `remote_read_file`, scheduled wakeups,
project and secret tools are not native host tools. The toolkit has no launch,
workspace-management or generic file operation.

Pi, Codex, Antigravity and Gemini conversations can continue in Claude Code on
the same host through the harness picker, as a seamless switch or a linked
conversation, and can fork a thread into Claude Code. A seamless switch retains
the source while waiting for bridge registration and an acknowledgment of the
verified archive pointer. Claude Code conversations can switch to the other
harnesses like any other source.

New Claude conversations, including handoff destinations, request native **Auto**
when the installed CLI offers it. If Auto isn't offered or the CLI reports a
manual fallback, the bridge uses native Default. Other unexpected initialization
modes fail closed. Exact resume restores the saved mode; older threads without
a saved choice keep Default. No default or fallback selects bypass.

The conversation toolbar's **YOLO** button selects native `bypassPermissions`.
Click again to restore the previous mode (Auto or Default if no prior selection
is known). The adjacent picker lists the CLI's other modes. Only native readback
changes the active indicator. Changing modes doesn't answer an existing form.
On an idle-only bridge, keep the conversation open to apply a staged selection
when that exact runtime is idle. Bridges predating the permission setter cannot
switch modes. An unarmed CLI can instead stage bypass for the next exact resume;
a new thread must have a saved turn to be resumable. No automatic reload occurs.
No pending choice grants a tool request. Claude's own rules and hooks can allow or deny actions without a
prompt. Only an actual `can_use_tool` request matched to an acknowledged active turn
can show **Deny** or **Allow once**. Concurrent requests are reviewed individually in arrival order.
Long inputs have a labeled preview: **Inspect complete request** pages through
the full escaped JSON directly from the host while that question is open.
Allow once passes the original input unchanged. Tool shields and the permission audit distinguish operator decisions, timeouts,
disconnects and cancellations. Starchoir never
applies permission suggestions, retries a denied action or creates an allow rule. Antigravity's
skip-approval settings do not apply.

### Antigravity

Launchers offer Antigravity wherever they find `agy` (or `STARCHOIR_AGY_BIN`). The bridge starts sandboxed ACP over
stdio with telemetry disabled, no client filesystem or terminal capabilities,
and a session-scoped Starchoir MCP server. For a scoped tool permission request with an unambiguous `allow_once`
option, the dashboard shows the tool, directory and arguments. If ACP also
offers an unambiguous `allow_always` option, selecting it persists the native
rule. Deny, bridge disconnect and timeout do not grant permission. Configure login on the host before rollout; Starchoir does not
handle provider credentials. ACP resume targets the recorded session ID and
imports bounded user and assistant text during `session/load`. If only
`session/resume` is available, there is no history import. A prompt write alone does not count
as delivery; the bridge waits for a scoped turn update or prompt result.

With content sharing enabled, agy offers linked file previews and Shared Files.
Use Markdown links to the actual host path, including a trailing slash for a
folder. The bridge uses the existing checked file relay. A link does not grant
access. `export_folder` exports ordinary folders for this conversation only;
dashboard folder approvals also
belong to the exact agy conversation and survive an exact reload or resume.

Uploads require a bridge with resumable
upload support and private storage on the owning host. The paperclip, drop and
image paste use the same conversation-scoped upload queue as Pi. Uploading
alone does not start a turn. Send includes links to completed local files as
ordinary prompt text; ACP filesystem capabilities and sandbox rules are unchanged.

Previews do not depend on ACP file tools. For a live legacy bridge on the coordinator's Linux host,
the coordinator can serve the same checked reads and folder approvals without
restarting the session. This preview fallback cannot receive uploads. It matches its
local enrollment and the conversation's private PID lock to the running bridge and its actual working directory. A
legacy session on another host needs an updated Starchoir bridge there; its paths
are never opened on the coordinator.

Seamless harness switching needs the coordinator and dashboard together. Install
updated native bridge bundles on the launch host for Codex graceful end; an
already-running bridge retains its advertised capabilities. Without graceful end,
the picker offers a linked conversation that leaves the source running. Pi
sources need a registered session file and a destination bridge with direct Pi
file support. Other sources need ccrider and the owning host's index. No
filesystem grant moves with the switch.

End session stops the idle Codex or agy bridge without deleting history. Reload native
bridge replaces the process in the same tmux pane, using the installed bridge,
original executable, working directory, machine enrollment and ACP session ID.
It requires exact ACP load/resume support and Node's POSIX `execve`. Neither
action dispatches through the deferred Pi reload queue or resends a prompt.
Resolve approvals, queued messages, pending settings and unconfirmed work
first. Check the host if a new runtime does not appear. ACP 1.5.16 advertises no
compact capability and rejects `session/compact` with method-not-found. Starchoir
does not send `/compact` as a substitute.

### Gemini CLI

Launchers offer Gemini CLI wherever they find `gemini` (or `STARCHOIR_GEMINI_BIN`). The
bridge reuses the Antigravity ACP bridge (`gemini --acp --skip-trust`), so turns,
cancellation, redirect, approvals, Starchoir auto-approve, file previews, uploads and
`session/load` resume behave the same. Gemini reports approval modes and models
through ACP `modes`/`models` and changes them with `session/set_mode` and
`session/set_model`; it reports no thinking levels. New conversations start in
YOLO; a mode chosen in the dashboard persists across exact resume.
`--skip-trust` trusts the launch directory for that process only, since Gemini
refuses every mode except Default and Plan in an untrusted folder.

Google account sign-in for Gemini CLI is no longer accepted for individual Code
Assist accounts. Use Provider login, Native CLI `native:gemini`, and choose a
Gemini API key or Vertex AI (express mode API key, or project and location with
application default credentials on the host). Starchoir stores the value privately in
`native-credentials/gemini.json` in its state directory and hands it to each
Gemini process through its environment and ACP `authenticate`. Gemini CLI then
records the selected method in `~/.gemini/settings.json` and removes cached
Google credentials. A bridge whose credentials Gemini rejects stays visible
with an authentication provider issue and Gemini's message, and does not send
prompts.

### Messaging in native sessions

Native sessions offer `remote_sessions`, `remote_message`, `remote_reply` and
`remote_message_status` by default; set `STARCHOIR_NATIVE_PEERS=0` on the launcher to
turn them off. Both enrolled machines must also enable Starchoir peer messaging. The host uses its authenticated
agent connection. Workspace discovery, per-message approvals, reply routes and
receipts are the same as for Pi. Native sends are follow-ups only. A busy
native recipient returns `rejected_busy`; nothing is queued or retried. An idle
recipient starts a normal turn labeled as peer input. `invoked` confirms native
acceptance, not completion. Use the original send ID to check status.

Separately, native sessions join the local pi-intercom broker at
`~/.pi/agent/intercom/broker.sock` when it exists. `STARCHOIR_NATIVE_INTERCOM_SOCKET`
points them at a different private broker socket, or `off` disables Intercom. It must be
a pi-intercom Unix broker socket with `exact-send-v1` support. The socket and its
parent directory must be owned by the launching user with no group/other
permissions. The host registers its own runtime, process and conversation in
`PI_INTERCOM_SCOPE_ID` (or the broker's default scope). No broker auto-start,
reconnect, offline mailbox reclaim, SSH relay or Pi identity impersonation.
Intercom is a separate local trust domain; Starchoir workspace approvals do not
govern it. Leave the variable unset when only Starchoir routing is intended.

Use `intercom_sessions` for exact `id` / `endpointEpoch` addresses,
`intercom_send({to,epoch,text,intent:"task"})` to request a wake for authorized
work, or `intent:"fyi"` for passive information. Explicit `noWake:false` or
`true` are compatibility alternatives; missing or conflicting intent sends
nothing. `intercom_reply` takes the received ID as `replyTo` and `text`.
For an ordinary message, include intent; the broker delivers a new exact-address
message to the recorded sender and epoch. For a pending ask, omit intent so
the broker binds the answer to that ask. Use
`intercom_status({id})` to inspect this runtime's outgoing delivery and receipt.
A socket delivery alone does not confirm model input. Native recipients report
`injected` after turn acceptance and `expired` for busy or unsupported input;
they do not inject text into active turns. Passive (`noWake`) messages cannot
be appended to a native transcript without a turn, so they expire there. Pi
recipients retain their own delivery policies. The bridge reads the broker's
adjacent `config.json` on launch: `enabled` and `inboundTrigger` apply; new
sends always require a choice rather than inferring `defaultNoWake`.
`confirmSend` disables native Intercom sends/replies rather
than bypassing confirmation. Local routes and receipt IDs last for this runtime
only (up to 4096 in each direction). No attachments or blocking asks.

Both integrations default off. ACP receives a per-session stdio MCP descriptor;
no settings files are written. Codex registers dynamic tools on `thread/start`;
resume uses the thread's saved catalog, and the host still enforces the current
opt-ins. Start a new Codex thread to add tools to an older catalog. Use a
matching coordinator and native bridge. No dashboard token is needed by a tool.

## Upgrading

Back up the state directory (see [backup](#retention-backup-and-recovery)), then
update the package, restart the service and reload agents:

```sh
npm install -g @starsong/starchoir@latest
systemctl --user restart starchoir
```

Update `@starsong/starchoir-agent` on each agent machine through Pi's package
management, then `/reload` idle Pi sessions or use **Reload all sessions when
idle** in the dashboard. Upgrade the coordinator before starting new native
bridges. Pi versions are informational and do not gate connection. Database
format v1 has no downgrade tooling; keep the backup until the new version has
run.

## Upgrading from a PiRC install

Starchoir was previously published as PiRC (Pi Remote Coordinator). Existing
installs keep working after the upgrade; the changes are:

| Item | Before | Now |
| --- | --- | --- |
| Coordinator package and command | source checkout, `apps/coordinator/dist/cli.js` | `@starsong/starchoir`, `starchoir` |
| Agent package | `packages/pi-extension` from a checkout | `@starsong/starchoir-agent` |
| Enrollment command | `pi-remote-enroll` | `starchoir-enroll` |
| OpenClaw plugin id | `pi-remote` | `starchoir` |
| Environment variables | `PI_REMOTE_*`, `PIRC_*` | `STARCHOIR_*` |
| Coordinator state | `~/.local/state/pi-remote-coordinator` | `~/.local/state/starchoir` |
| Agent state | `~/.pi/remote-coordinator` | `~/.local/state/starchoir-agent` |
| OpenClaw state | `~/.openclaw/pi-remote` | `~/.openclaw/starchoir` |
| Coordinator link state | `~/.local/state/pi-coordinator-link` | `~/.local/state/starchoir-link` |
| systemd unit | `pi-remote-coordinator.service` | `starchoir.service` |
| launchd label | `net.example.pi-remote-coordinator` | `net.example.starchoir` |

Development builds between PiRC and Starchoir used the name Conning: `CONNING_*`
variables, `~/.local/state/conning`, `~/.local/state/conning-agent`,
`~/.openclaw/conning`, `~/.local/state/conning-link` and `conning.service`.
They are handled like the PiRC names below.

Old environment variable names still apply while the `STARCHOIR_*` variable of
the same name is unset. Rename them in service files when convenient.

The coordinator moves its own state directory: `starchoir serve` renames
`~/.local/state/pi-remote-coordinator` to `~/.local/state/starchoir` when the new
directory does not exist and no running coordinator holds the old lock, and
leaves a symlink at the old path. The CLI's other commands use whichever
directory exists. An explicit `STARCHOIR_STATE_DIR` (or the old
`PI_REMOTE_STATE_DIR`) is used as is.

Agents do not move their state, because several Pi processes can share it. An
existing `~/.pi/remote-coordinator` stays in use as long as
`~/.local/state/starchoir-agent` does not exist. To move it, stop every Pi
session and native bridge on that machine, then run
`mv ~/.pi/remote-coordinator ~/.local/state/starchoir-agent`. The same applies to
`~/.openclaw/pi-remote` and the coordinator link directory.

To switch a service to the npm package: install `@starsong/starchoir`, stop and
disable the old unit, install `starchoir.service` from [`deploy/`](../deploy)
with your existing environment values, and start it. On the agent side, install
`@starsong/starchoir-agent` with Pi, remove the checkout path from Pi's installed
packages, and `/reload`. Existing enrollments remain valid.

In OpenClaw, enable the `starchoir` plugin and channel in place of `pi-remote`,
including in explicit plugin allowlists and `plugins.entries` configuration.

Browsers keep their saved drafts, layouts and settings; on first load the
dashboard moves them from the older storage keys.

## Running from a source checkout

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run check:package
node apps/coordinator/dist/cli.js serve
```

`npm start` runs the same server. Run it from the checkout root: it serves
`apps/web/dist` relative to the working directory unless `STARCHOIR_WEB_DIR` is
absolute. The checkout's CLI accepts the same commands as `starchoir`, and
`node packages/pi-extension/dist/enroll.js` replaces `starchoir-enroll`. Install
the extension from the checkout with `pi install /path/to/starchoir/packages/pi-extension`.

`npm ci` applies the pinned `brace-expansion` security patch to Pi's nested
dependency. If installing with `--ignore-scripts`, run `npm run patch:pi`
explicitly before tests or using the checkout's Pi executable. The dependency
security test verifies the version Pi actually loads, not just the audit lock.

Open `http://localhost:8787` on the coordinator host for local use. For remote
access configure the HTTPS origin first, as described above.

When a systemd user service runs `apps/coordinator/dist/cli.js` from a
checkout, `scripts/deploy-local.sh` deploys the current tree: it installs
dependencies, builds, checks that every bare import in the server bundles is
installed, restarts the service (`STARCHOIR_SERVICE`, default `starchoir`) and waits
until it listens again. Connected Pi sessions load the rebuilt extension on
their next reload.
