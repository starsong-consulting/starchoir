# Security model

Starchoir is a control plane for agents that run commands on your machines.
Whoever controls the dashboard can make those agents act with their users'
permissions on every enrolled machine. Treat dashboard access like shell access to
all of them. This page summarizes how Starchoir protects that access; the
[threat model](threat-model.md) has the full detail.

## Who it is for

Starchoir has a single administrator. There are no team accounts and no
per-user permissions, and every signed-in browser sees every session. It is meant
for a private network such as a tailnet. It makes no safety claim for exposure to
the public Internet or for several users sharing one coordinator.

## Network

- The coordinator listens on `127.0.0.1` only. Other devices reach it through an
  HTTPS reverse proxy on the same host; Tailscale Serve is the recommended
  one. Listening elsewhere needs `--host` together with
  `--dangerously-expose-to-network`, and warns on every start.
- It accepts only requests addressed to its configured origin, which blocks DNS
  rebinding, and checks the `Origin` of browser requests, which blocks cross-site
  requests.
- Agents connect out to the coordinator. Nothing listens on agent machines.

## Credentials

- Browsers sign in with a generated 256-bit admin token and get a `Secure`,
  `HttpOnly` cookie, valid for eight hours or 30 days. The token is shown once by
  `starchoir start`, and never by `serve`. Keep it in a password manager and out
  of agent sessions.
- Each machine creates its own Ed25519 key locally. Enrollment uses either a
  one-time token or [Voice pairing](machines.md#pair-a-local-computer-with-starchoir-voice)
  approved by the dashboard administrator. Both expire after ten minutes.
  Only approve a pairing you initiated and compare the code on both devices.
  The coordinator stores the public key. The agent signs a fresh challenge on
  every connection. Revocation takes effect within a second.
- Provider credentials stay on the machines where the harnesses run. Secret
  requests write values to private files on the session's machine without
  passing them through the transcript.

## What agents can do

- Enrolling a machine lets the administrator start agents on it, as the user who
  enrolled it, unless that machine sets `STARCHOIR_LAUNCH_SESSIONS=off`.
- Launching sessions from the dashboard is off until the coordinator sets
  `STARCHOIR_LAUNCH_SESSIONS=on`. The dashboard then chooses a directory and a
  harness, never a command line.
- Native sessions run in the approval mode you choose, including modes that skip
  approval entirely, such as YOLO. Project files and harness configuration in the
  chosen directory run under the harness's own trust rules.
- Messages between sessions are off until you enable both machines, and messages
  across workspaces need your approval unless you set a standing rule.

## What is shared

By default, connected sessions share live content with the coordinator: messages,
tool calls with their arguments and output, and image previews. Prompts and tool
output can contain paths, commands, source code and secrets. Model thinking is
never shared. The coordinator keeps the last 30 entries of each conversation in
its database; the rest stays in memory.

`STARCHOIR_CONTENT=off` on a machine shares metadata only. `/starchoir disconnect`
stops sharing for one Pi session at once. Do not use content sharing for work
whose disclosure to the coordinator host is not allowed.

## Your part

- Keep the coordinator on loopback behind Tailscale Serve, with tailnet access
  rules that admit only you and your agent machines.
- Keep the admin token out of prompts, URLs, shell arguments and project files.
- Enroll only machines you trust, and revoke machines you retire.
- Back up the state directory encrypted, since it holds the admin token.

Report vulnerabilities as described in
[SECURITY.md](../SECURITY.md).
