# Enrolling machines

Every machine that runs agents, including the coordinator host when it runs
agents, has its own identity: an Ed25519 key that it creates when you enroll it.
The coordinator stores only the public key. Agents on that machine (the Pi
extension, a native session bridge or the launcher) sign in with that key over
an outbound WebSocket.

## Pair a local computer with Starchoir Voice

Hosted sessions need only a browser. Use Voice when you also want sessions to run
on your computer. The dashboard can run commands as your user, including outside
the project directory. Only pair with a coordinator you trust.

1. In **Settings > Machines > Starchoir Voice**, copy the pairing command. On
   macOS, Linux or WSL install tmux, your chosen harnesses and the agent package
   (`npm install -g @starsong/starchoir-agent`).
2. Run the command on that computer in a terminal outside a session. Check the
   addresses before confirming. Voice generates a fresh Ed25519 key and opens
   the dashboard. If needed, use the printed link. Sign in, compare the code in
   the browser with the terminal, then approve. The request expires after ten
   minutes. If the approval is interrupted, check Machines before pairing again.
3. Wait for the terminal to say **Paired**, then run `starchoir-voice start`.
   Leave it running to offer the computer as a launch target. To include Pi
   sessions install the [Pi extension](#connect-pi) as the same user. The
   existing [launcher service](service.md#launcher-on-agent-machines) can run
   the launcher in the background. No inbound port or local tunnel is needed.

`starchoir-voice status` shows the saved identity. Ctrl+C stops the foreground
launcher, not independent sessions. **Revoke** in Machines disconnects all agents
using that identity and blocks reconnects. Stop them locally before using
`starchoir-voice forget` to remove the shared key. Transcripts are retained.
Existing token enrollments continue to work and do not need pairing again.

For hosts behind browser-only authentication, set `STARCHOIR_VOICE_ORIGIN` to
a separate bare HTTPS origin. Forward only `/agent` (WebSocket upgrade),
`POST /api/voice/claim` and `POST /api/agent/agy-launch-policy` to the same
coordinator, preserving the Host header. Keep the dashboard and approval routes
behind browser authentication. Pairing URLs contain public data in the fragment.
The coordinator requires an authenticated administrator to approve the exact
key, addresses, nonce, computer name and expiry. The private key stays local;
the computer signs the approved request before enrollment. An unapproved claim
does not register a computer. Pending approvals expire on coordinator restart.

## Enroll a machine

1. On the coordinator host, write a one-time enrollment token. The file's
   directory must belong to you with mode 0700:

   ```sh
   starchoir enroll-token ~/.local/state/starchoir/enrollment-token
   ```

   The token is valid for ten minutes and can be redeemed once.

2. Move the file to the machine over an authenticated channel such as SSH, into
   a directory with mode 0700, keeping the file at mode 0600:

   ```sh
   ssh my-laptop 'mkdir -m 0700 -p ~/.starchoir-enroll'
   scp -p ~/.local/state/starchoir/enrollment-token my-laptop:.starchoir-enroll/
   ```

3. On the machine, in an ordinary terminal outside any agent session,
   enroll with the coordinator's origin and a label for the machine:

   ```sh
   npm install -g @starsong/starchoir-agent
   starchoir-enroll https://coordinator.example.ts.net ~/.starchoir-enroll/enrollment-token my-laptop
   ```

   Without a global install, `npx -p @starsong/starchoir-agent starchoir-enroll ...`
   does the same.

4. Delete the token file on both machines.

The key and configuration go to `~/.local/state/starchoir-agent/machine.json`
(mode 0600, in a mode 0700 directory). `STARCHOIR_AGENT_DIR` moves that
directory. Keep it out of projects, Pi session trees and synced folders, and never
copy it to another machine: each machine enrolls on its own.

If enrollment fails, the command prints only a generic message so that no secret
ends up in a log. Check that the token file is yours with mode 0600 in a mode
0700 directory, that it is less than ten minutes old and unused, that the origin
is the HTTPS address the coordinator is configured with, and that the machine is
not already enrolled. An existing `machine.json` stops re-enrollment; revoke the
machine and remove the file first.

## Connect Pi

Install the agent package into Pi:

```sh
pi install npm:@starsong/starchoir-agent
```

Start Pi as usual, or run `/reload` in a session that is already open. Each Pi
session you start appears in the dashboard. In Pi, `/starchoir`
manages the session's connection:

| Command | Effect |
| --- | --- |
| `/starchoir status` | Show the connection state |
| `/starchoir disconnect` | Disconnect this session and stop sharing its content |
| `/starchoir connect` | Connect again after a disconnect or a refused connection |
| `/starchoir reconnect` | Close the connection and retry immediately |

None of them take or show secrets. A disconnected session cannot be reconnected
from the dashboard; run `/starchoir connect` in its terminal.

The extension also gives Pi the Starchoir tools: messages to other sessions,
threads, workflows, channels, wake-ups, file sharing and secret requests. They
are described in the pages on [using the dashboard](dashboard.md).

## Sessions started by the dashboard

To let the dashboard start Claude Code, Codex, Gemini CLI, Antigravity or new Pi
sessions on a machine, run the launcher there, or keep a Pi session connected.
[Launching sessions](launching.md) covers both. An enrolled machine accepts launch
and resume requests by default; set `STARCHOIR_LAUNCH_SESSIONS=off` in its
environment if it should only be observed.

## What a machine shares

By default the coordinator sees each session's full working directory, machine,
name, model and activity, and live content: user and assistant messages, tool
calls with their arguments and output, and image previews from tools. Model
thinking is never shared. The coordinator keeps the last 30 entries of each
conversation so that it can show them while the session is offline; everything
else stays in memory.

To share metadata only, set `STARCHOIR_CONTENT=off` in the environment of the
machine's agents before they start. That also turns off file previews,
uploads, questions in the dashboard and secret requests for those sessions. To
stop sharing one Pi session at once, run `/starchoir disconnect` in it.

## List and revoke machines

```sh
starchoir machines
starchoir revoke <machine-id>
```

`machines` prints each machine's ID, label and whether it is revoked. Revocation
takes effect within one second: the machine's sessions disconnect and its key no
longer signs in. A revoked machine stays listed. To bring it back, remove its
`machine.json` and enroll it again, which creates a new identity.

To replace a machine's key, revoke the old identity, stop or reload its agents,
remove `machine.json` outside any agent session, and enroll again with a new
token.
