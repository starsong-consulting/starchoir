# Enrolling machines

Every machine that runs agents, including the coordinator host when it runs
agents, has its own identity: an Ed25519 key that it creates when you enroll it.
The coordinator stores only the public key. Agents on that machine, whether the
Pi extension, a native session bridge or the launcher, sign in with that key over
an outbound WebSocket.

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

3. On the machine, in an ordinary terminal rather than inside an agent session,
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
session you start shows up in the dashboard on its own. In Pi, `/starchoir`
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
