# Threat model

## Trust boundary

Starchoir is a single-user control plane for coding agent sessions (Pi TUIs, and
Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity sessions run by the native host),
reached over a Tailnet or another authenticated HTTPS proxy. Administrative
control can cause the agents' normal tools to act with the agent user's
filesystem/network permissions. Tailnet membership alone is not application authorization, and an
extension is not a sandbox. Trust the coordinator host, browser, enrolled Pi host,
installed extensions, model/tool permission policy, and the local user account.
A compromised coordinator/admin can submit harmful prompts; a compromised agent
can lie about its own state/results. Neither is mitigated by command deduplication.
No public-Internet or multi-tenant safety claim is made.

Optional local tmux launching grants administrators process-start authority as
the coordinator OS user. It accepts a directory (absolute or `~`-relative), a request UUID,
a harness among the CLIs installed for that OS user (found on the launcher's
`PATH`, next to its Node.js or in `~/.local/bin`, or set by `STARCHOIR_*_BIN`), a
session name passed as Pi's `--name`, and dashboard metadata (label, workspace,
handoff source); never shell commands, executable paths or other arguments.
Installing a harness CLI for that user therefore offers it for launching. Pi and
tmux executables are operator configuration. Directory resources and globally installed extensions
may execute code under Pi's trust policy; choosing a directory is not a sandbox.
Enable launching only when the administrator is trusted with this OS account.

Native harness sessions run with the approval mode the administrator selects,
including modes that skip tool approval entirely. An enrolled machine also
accepts launch and resume requests for Pi by default (`STARCHOIR_LAUNCH_SESSIONS`
on the agent, POSIX only); set it to `off` on machines that should only be
observed. Enrolling a machine therefore grants the coordinator administrator
the ability to run agents, and through them commands, as that machine's user.

## Protections

- IPv4 loopback listener by default; HTTPS through Tailnet-only Serve (recommended)
  or an equivalent private reverse proxy, with restrictive ACLs. Never expose it
  publicly. Another listen address needs `--host <ip>` plus
  `--dangerously-expose-to-network` and warns on every start; it widens who can
  reach the login, enrollment and agent endpoints, and the proxy hop is plain HTTP.
  Credentials, Host and Origin checks apply unchanged.
- Ed25519 fresh-challenge machine auth. Only public keys on server. One-use, short-
  lived enrollment capability consumed transactionally. Immediate application
  revocation check before control, plus socket termination within one second.
- Voice binds dashboard approval to a public key, random nonce, label, expiry
  and both origins. The terminal and dashboard derive a comparison code from
  this payload. A link is not proof of ownership: the agent signs the payload
  and the coordinator checks the approval before enrolling it. An attacker can
  send a link for their own key, so the administrator must compare the code
  against a pairing they initiated. An optional machine-only host accepts
  claims, signed policy requests and agent sockets, never browser APIs.
- Generated 256-bit admin secret stored 0600, shown once by `starchoir start` on
  the start that created it, only to an interactive terminal, never by `serve`; random session cookie, no browser
  storage token, eight-hour expiry (30 days when the user chooses to stay signed
  in) and explicit logout. Logins are stored as hashes in SQLite and survive a
  coordinator restart. Deleting `admin-token` and restarting rotates the secret
  and signs out every browser.
- Exact Host, same-origin mutation checks, no CORS, browser Origin forbidden on
  agent/enrollment endpoints. Host protects loopback DNS-rebinding; Origin protects
  browser CSRF/WS abuse. Neither replaces credentials for non-browser clients.
- Strict runtime validation, allowlisted control/activity kinds, frame/rate/table/
  output limits, no generic RPC/shell method, no slash/template expansion.
- Durable pre-invocation ledger and sequence floor, runtime/session target checks,
  result attribution/deduplication and no general server-side offline dispatch queue.
  An explicitly requested seamless harness switch persists queued prompt text in
  the private coordinator SQLite database until confirmed. Unsent and unconfirmed
  inputs remain recoverable to the administrator. Inventory contains counts and
  phases, not text. A confirmed invocation clears the FIFO payload; database
  backups and WAL pages may still contain it.
  Browser tab memory holds editable unsent messages for reconnect delivery,
  preserving their delivery modes. Prompts wait for an idle session with no pending
  messages; unconfirmed deliveries are held without automatic resend.
- Conversation snapshots may be held in bounded tab memory for switching and
  conditional revalidation, never localStorage or disk. Cached content cannot enable
  controls; current inventory governs liveness. Generation/sharing changes invalidate
  snapshots and logout clears them.
- HTTP errors never include stack traces. Responses to authenticated administrator
  requests may name the rejected field or echo a short upstream error. Application
  logs are startup/failure notices with short, quoted validation reasons, not
  prompt/tool/thinking/session transcripts.
- React text escaping, CSP without inline scripts, no HTML/markdown rendering of
  untrusted session labels. Source data never enters script or shell interpolation.
- Markdown uses Marked only as a lexer; tokens map to explicit React elements, never
  generated HTML. HTML tokens stay escaped. Links permit HTTP(S) only and use
  `noreferrer noopener`; external image tokens do not trigger automatic requests.
  Rendering bounds token count and nesting depth. Local file tokens are explicit
  preview buttons, not navigations; they use authenticated, scope-checked file RPC.
- Message math uses KaTeX's untrusted, bounded MathML output and a presentation-only
  element/attribute allowlist. Raw MathML uses inert XML parsing without DTDs or
  processing instructions. Neither path admits scripts, HTML integration points,
  links, resource elements or inline CSS; unsupported input stays escaped text.

## Deliberate data exposure

By deliberate choice, the full cwd and the machine identifier are shared by default.
Session name/model and lifecycle timing may also be sensitive. Every authenticated
browser administrator can see all enrolled sessions. Session token/cost totals,
subscription/API mode and canonical provider failures are metadata. The selected
conversation's Usage icon reads bounded account allowance windows, plan names,
spending amounts or balances for that authenticated viewer while the tab is
visible, even with the panel closed. Automatic reads are limited to once per
minute and never execute model work. Provider credentials, account
identifiers and raw responses stay on the Pi host. Shared failure rows may include
up to 1,000 characters of the first sanitized provider error clause, excluding
request payloads, headers, stacks and debug suffixes. Credential patterns, account emails and URL details
are redacted; the dashboard renders diagnostics as plain text. Usage HTTP requests use fixed
vendor endpoints, reject authenticated redirects and do not execute model work.

**Live conversation content is shared by default.** Connected extensions stream
user and assistant text and compact tool activity to the coordinator. Authenticated
viewers can request bounded tool arguments, output, details and raster previews;
explicit searches can request matching excerpts. Legacy extensions stream tool
previews eagerly. Prompts and tool data can contain file paths, command lines,
secrets and source excerpts. Model thinking/reasoning, signatures, provider
metadata and non-image media are excluded, but other content is not redacted.
Recent branch content is backfilled at registration. Opt out per machine with
`STARCHOIR_CONTENT=off`, or stop sharing immediately with `/starchoir disconnect`.
Do not enable this on sources whose disclosure is prohibited.

**Private secret submission bypasses the transcript.** The `request_secret` tool
opens a masked dashboard dialog. Submission uses authenticated file RPC scoped to
the pending request ID, never prompt/control dispatch. Its value exists in
browser/coordinator/agent memory during transfer and in a 0600 file under private
agent state, outside workspace/upload/export roots. It is not stored in browser
recovery, coordinator SQLite, activity or notifications. Only a path and handling
instructions enter the tool result. Files expire within one hour while the session runs;
disposal removes files created by that runtime, and the same conversation's next
initialization removes expired files after a crash. Ordinary tools can still read
or print them, so consuming commands must keep values out of tool output and
arguments. Processes running as the same OS user remain trusted.

**File transfers grant deliberate filesystem access.** With content sharing enabled,
an authenticated administrator can upload files of any size (20 MiB with an older agent) to the selected conversation's
private folder and read workspace or own-upload files. Additional export
folders require an explicit `export_folder` grant from that conversation or an
explicit dashboard approval of a folder that contains the blocked file. Both paths use
the same per-conversation validation; the tool is bound to the invoking session
identity and cannot grant or revoke access for a different conversation. Grants persist per conversation in mode-0600 files; new
and forked conversations do not inherit them. Grants are checked on every read and
cannot expose private state or other conversations' uploads. Invalid configuration grants no exports. There is no recursive file browser
or automatic extraction of filesystem contents. Links are followed only when their
target stays inside an approved folder and private agent state is denied; an
approved folder shares everything in it, including dotfiles and credentials. Same-account processes can change files and are trusted;
path/inode/version checks are not an OS-level sandbox or transactional snapshot.

Upload folders/files use 0700/0600, with per-conversation quotas. Completed uploads
remain on the Pi host until explicitly removed; there is no machine-wide retention
policy. Remote payloads are relayed in bounded chunks without coordinator disk storage.
Same-host uploads use private temporary staging files after a local filesystem proof;
the files are removed after each batch. Same-host downloads retain the same path,
grant, inode and version checks as agent reads.
Browser previews are click-initiated. HTML files up to 1 MiB can be shown as static content in a sandboxed, opaque-origin iframe. The coordinator strips executable elements, navigation and remote resource attributes, disables form controls, and serves the result with a restrictive sandbox CSP that blocks scripts and network resources while allowing inline styling and data images. The temporary, browser-session-scoped copy is memory-only, is released on close when connected, revoked on logout, and expires after two minutes. Local files are sent to the coordinator only after explicit confirmation; source view and download remain available. **Open interactive** navigates a new tab to the original HTML. Local attachments use a separate temporary copy. Shared files have stable, directory-shaped URLs: each HTML navigation needs a control login and a live, authorized read on the owning host. A navigation from the opaque tab can pass through a constant, script-free continuation page to send the viewer's Strict cookie. File bytes are version-bound, not retained on the coordinator. The document policy allows inline scripts, but blocks fetch, external scripts, form submissions and framing. COOP detaches the tab and the sandbox omits `allow-same-origin`.

The Strict dashboard cookie cannot authenticate opaque subresource requests (including anonymous font requests). For shared files the coordinator rewrites explicit passive HTML references into a random two-minute URL namespace. Authorized stylesheets register their relative CSS dependencies in the same namespace. Its exact-file allowlist is bounded to 512 entries, with at most 64 namespaces; it cannot list a directory, issue a grant, or serve HTML. A request must match its resource destination and pass fresh checks for the issuing login, live session/runtime, file scope and type. Logout or host-side revocation cuts off further reads. Only these passive responses permit cross-origin embedding and anonymous CORS for `Origin: null`. Responses use no-store, nosniff and no-referrer; never log asset URLs. Local-copy policies and dashboard API origin checks are separate. Other text is rendered as inert text.
Raster and SVG images use image elements, PDF pages use PDF.js with scripting
disabled, and 3D/KiCad files use bundled renderers. STEP inputs and output geometry
are bounded, and parsing runs in a terminable worker; its worker-only CSP permits the OpenCascade binding generation
that the main dashboard CSP forbids. Audio and video use native controls and a
scope-checked streaming endpoint with an allowlisted MIME type. Downloads use a
scope-checked octet-stream attachment URL. Preview buffers are bounded and Blob
URLs are revoked on close; downloads and uploads create browser/OS-managed copies.

Content is held in bounded coordinator memory and cleared when the agent
disconnects or its runtime changes, except for a bounded display tail: the last 30
conversation/group slots (128 KiB) and up to 128 KiB of requested or legacy tool
details per lineage are written to SQLite, for up to 100 lineages.
Media previews are never persisted. Nothing is written to audit records, logs or
session files. Prompts and other content travel transiently through that
memory and become normal input in the original Pi session and model context. Audit
stores SHA-256 content hash/length, not prompt text, and content frames are not
audited at all; short predictable prompts may be guessable from those hashes for the
command path. Metadata and machine credentials are not encrypted by this app at
rest; use disk encryption and restrictive backups.

While Pi compacts, the receiving extension saves waiting peer messages, including
text and routing details, in its private local SQLite ledger. The coordinator's
command audit still contains no message text. A known handoff result removes the
saved frame. An interrupted handoff can leave the text on disk for review and is
not replayed. Protect the agent state directory and its backups like Pi history.

Credentials must be handled outside Pi's prompts/tools and transcript. CLI commands
accept protected file paths, not raw tokens. Shell history can retain file paths and
labels, so choose them accordingly. User-local state is still readable by the same
OS account (including Pi's tools). Protect that account and never grant remote
prompt control to someone not trusted with the Pi session's normal capabilities.

**Integrations send data to third parties only when configured.** Web push
notifications go through the browser vendor's push service, encrypted to the
subscribed browser; the service sees timing and size. Usage panels call fixed
provider endpoints from the agent host. Alert webhooks (Alertmanager or generic)
are accepted only with a per-source token and without a browser Origin; their
labels and annotations become channel events visible to subscribed sessions.
The optional Agent Mail operator bridge gives the coordinator authority to review mail
and manage direct sending. Only dashboard administrators can grant access. Enrolled
sessions can request access, see their own grants and send with a grant. The coordinator
derives the machine, conversation and runtime from the authenticated connection;
tool arguments cannot select another identity. As with other session tools, the
machine authenticates, so a compromised enrolled host can impersonate sessions
on that host. Agent Mail enforces account, recipient, duration and deny rules.
The operator key and mailbox credentials never travel in session tool frames.

OpenClaw and the mail broker connect as enrolled machines with the same
authentication and scope checks as other agents. The mail broker holds no mailbox
credentials: it forwards granted operations to Starchoir Agent Mail on its host,
with a separate Agent Mail token for each granted machine, and Agent Mail applies
its own rules on top of the broker's grants. Agent Mail keeps the credentials
encrypted in its store and receives its key, like the broker its tokens, as a
systemd encrypted credential. Optional board sync sends
project and session titles to the configured board service.

**Document previews run LibreOffice on the coordinator host.** When LibreOffice
is installed, an explicit preview of an office document converts it with
`soffice --headless` in a private temporary working directory, with a
persistent LibreOffice profile under the coordinator state directory and a timeout. The input comes from an enrolled agent's workspace, so a compromised
agent can feed crafted documents to LibreOffice's parsers. Do not install
LibreOffice on the coordinator host if enrolled machines are less trusted than
the coordinator.

**Agents can write shared instructions.** Connected sessions can save workflows
(saved procedures other sessions follow on request) at session, label, project
and workspace scope, and can update workflows they can see in those scopes; new
ones are enabled, and only the operator enables or disables them. An agent's save
that creates, changes or moves a global workflow waits for the operator's approval
in the dashboard, in the same queue as cross-workspace requests. Each change needs
its own approval; like other approval requests it is held only in memory and
expires after five minutes. Agents can also read and edit the project board for
their workspace. A prompt-injected agent can therefore plant instructions that
other sessions in its reach later follow. Review workflows in the dashboard, and
put less-trusted machines (mail, chat bots) in their own workspace.

**Compatibility with pre-rename installs.** For a transition period the
coordinator also accepts `x-pirc-*` and `x-conning-*` capability headers, the
`__Host-pi_remote` and `__Host-conning` login cookies, `PI_REMOTE_*`, `PIRC_*` and
`CONNING_*` environment variables and pre-rename storage
keys and file names. They carry the same values and pass the same checks as their
Starchoir names; none of them bypasses authentication.

## Residual risks / exclusions

No account management, role editor, team tenancy, trusted proxy identity headers,
end-to-end prompt encryption, interactive consent per remote control, hardware key
storage, or Tailnet penetration test. Global request budgets favor bounded
resources over fairness: a malicious Tailnet peer can deny service. Disk exhaustion,
host compromise, rollback from old backups and Pi/model asynchronous failures remain
operational risks. Browser/OS crash dumps and proxy access logs must be managed by
the deployer; do not enable body/header logging or debug transcript logging.

Recovering from uncertainty is manual inspection of the original TUI. A deliberate
new command with a new UUID is a new action, not proof that a prior action failed.
Never claim exactly-once execution or retry automatically because an ack was lost.
