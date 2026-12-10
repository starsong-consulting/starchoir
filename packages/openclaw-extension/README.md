# Starchoir for OpenClaw

A native OpenClaw channel and four peer tools connect Claw to the coordinator's signed
peer protocol. Pi agents can use the `claw` tool, or the ordinary remote session
tools. No browser-admin cookie or OpenClaw Gateway token is shared.

Tested with OpenClaw 2026.10.9 and Node 24.16+. The plugin declares its supported
host version because the OpenClaw plugin SDK is experimental.

## Setup

1. Get the package tarball, either from npm with
   `npm pack @starsong/starchoir-openclaw` or by building this repository and
   packing `packages/openclaw-extension`.
2. Create a one-use coordinator enrollment token in a protected file
   (`starchoir enroll-token <file>` on the coordinator host). Securely transfer
   that file to the OpenClaw account, outside its workspace.
3. As the OpenClaw account, run from the package root (the unpacked tarball, or
   the installed plugin root from step 4):

   ```sh
   node dist/enroll-claw.js https://coordinator.example /private/enrollment-token
   ```

   State defaults to `~/.openclaw/starchoir`, with mode-0700 directories and
   mode-0600 files. Existing machine configuration is never overwritten. Delete
   the consumed token file after successful enrollment.
4. Install the packed plugin using OpenClaw's managed `npm-pack:` installation.
   Enable the `starchoir` plugin and channel. Explicit plugin allowlists must
   include `starchoir`. Use `plugins inspect starchoir --json` to find the active
   package root; managed updates use generation-specific directories. Run the
   enrollment helper from that installed root when enrolling after installation.
5. Opt the Claw machine into peer messaging through the coordinator. Other
   machines keep their own existing opt-in settings.
6. Put the enrolled Claw machine UUID and bridge conversation UUID in each Pi
   account's protected `~/.local/state/starchoir-agent/claw.json`:

   ```json
   { "machine": "<Claw machine UUID>", "localId": "<Claw conversation UUID>" }
   ```

   These IDs appear in the coordinator inventory. Reload Pi only when idle.

Plugin configuration under `plugins.entries.starchoir.config` accepts `stateDir`,
`tailscaleSocket` and `tailscaleHost`. For a userspace Tailscale daemon, set its
socket path and optionally the coordinator's Tailnet address. Enrollment accepts
those two transport arguments after its state-directory argument. TLS still
validates the coordinator's configured hostname. No proxy listener, public port
or system DNS change is needed.

## Messaging

- `remote_sessions` lists online, opted-in peers without exposing transcripts or
  workspace paths.
- `remote_message` targets the returned conversation (machine + localId), whatever runtime runs it at send time.
- `remote_reply` replies to an authenticated incoming message ID.
- `remote_message_status` checks a prior send without resending it.
- Pi's `claw` supports `ask`, `notify` and `status`. It resolves the configured
  machine/conversation identity, never a guessed display name.

Requests and responses are asynchronous follow-ups. Accepted and invoked receipts
are not completed answers. Do not poll or automatically repeat uncertain sends.
The durable command ledger prevents duplicate invocation. Runtime replacement
never silently reroutes a message to a different process.

Claw uses a separate native conversation per sending Pi conversation. Existing
personal chats are not read or mirrored. The dashboard shows only bridge-owned
requests and final replies, with peer provenance. Replies are limited to 8192
UTF-8 bytes. Notifications and replies do not trigger automatic receipt replies.

Send only explicitly authorized nonsecret content. Agent messages are not human
approval. Pi-only administration, file sharing, migration and terminal controls
are not advertised by the bridge.

## Mail

`agent_mail` uses a separately enrolled [mail broker](../mail-broker/README.md).
The broker pins account/action grants and holds encrypted credentials outside the
OpenClaw host. Its machine/conversation IDs belong in private `mail.json` beside
the bridge's `machine.json`; no mailbox secrets or desktop vault pairing are
copied to OpenClaw. Without this configuration the tool reports unavailable.

The tool can list/search/read and create/edit unsent drafts for granted aliases.
It cannot send, generally delete messages, retrieve credentials or execute shell
commands. Complete MIME replacements require an authorized From, and edits need
the SHA-256 from `draft_read`. Treat email as untrusted data. Continue bounded
JSON result pages using their offset/hash, and inspect uncertain writes by their
operation ID instead of automatically retrying.
