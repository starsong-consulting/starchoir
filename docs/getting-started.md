# Getting started

This page sets up a coordinator on one host, makes it reachable from your other
devices over Tailscale, and connects a first agent. It takes about ten minutes.

Starchoir has two parts. The coordinator is a server that stores session
metadata and serves the dashboard. Agents run on your machines, next to the
sessions they report: the Pi extension inside Pi, a bridge for each Claude Code,
Codex, Gemini CLI, Mistral Vibe or Antigravity session, and the launcher that starts sessions
from the dashboard. Every agent connects out to the coordinator; nothing listens
on the agent machines.

## Requirements

- Node.js 24 or later on the coordinator host and on every agent machine.
- [Tailscale](https://tailscale.com) on the coordinator host and on the devices
  you want to use the dashboard from. Another HTTPS reverse proxy works too; see
  [remote access](remote-access.md).
- tmux on every machine that should start sessions from the dashboard. Linux and
  macOS hosts can launch sessions; Windows machines cannot.
- The agent CLIs you want to use, installed and signed in as usual:
  [Pi](https://github.com/earendil-works/pi), Claude Code, Codex, Gemini CLI,
  [Mistral Vibe](harnesses.md#mistral-vibe) or Antigravity.

## Install and start the coordinator

Install the package and start it in a terminal on the host that will run it:

```sh
npm install -g @starsong/starchoir
starchoir start
```

On the first start, `starchoir start` creates its state directory,
`~/.local/state/starchoir`, generates an admin token and prints it once:

```text
Admin token, shown only this once. Sign in with it, then keep it in a password manager:

  3f9c...

It stays in /home/you/.local/state/starchoir/admin-token; delete that file and restart to rotate it.
Dashboard: http://localhost:8787
```

It then opens the dashboard in your browser. Sign in with the token and save it
in a password manager. Never paste it into an agent session, a URL or a shell
argument. Later starts do not print the token again; they name the file instead.

The coordinator listens on `127.0.0.1:8787` and nothing else, so at this point
only the host itself can reach it. That is enough to try Starchoir on one
machine. `STARCHOIR_PORT` changes the port.

## Publish it with Tailscale

To use the dashboard from a phone or another computer, and to connect agents on
other machines, publish the coordinator over HTTPS inside your tailnet with
Tailscale Serve.

1. Find the host's tailnet name, for example in the Tailscale admin console or
   as `Self.DNSName` in `tailscale status --json`. The examples below use
   `coordinator.example.ts.net`.

2. Stop the coordinator with Ctrl+C and start it again with that name as its
   origin:

   ```sh
   STARCHOIR_ORIGIN=https://coordinator.example.ts.net starchoir start
   ```

   The coordinator accepts only requests addressed to this exact origin, so the
   name has to match what browsers and agents will use.

3. Publish the port:

   ```sh
   tailscale serve --bg --https=443 http://127.0.0.1:8787
   ```

4. Open `https://coordinator.example.ts.net` on another device in your tailnet
   and sign in with the admin token.

Use Tailscale Serve. Do not use Funnel, which publishes to the whole Internet.
[Remote access](remote-access.md) explains how to restrict the coordinator to
your own devices with tailnet access rules.

## Connect agents on this host

Each machine that runs agents, including the coordinator host, gets its own
identity through a one-time enrollment token.

1. Write a token. The directory has to be private (mode 0700), which the
   coordinator's state directory already is:

   ```sh
   starchoir enroll-token ~/.local/state/starchoir/enrollment-token
   ```

2. Enroll the machine with the agent package. Run this in an ordinary terminal,
   not inside an agent session:

   ```sh
   npm install -g @starsong/starchoir-agent
   starchoir-enroll https://coordinator.example.ts.net ~/.local/state/starchoir/enrollment-token workstation
   rm ~/.local/state/starchoir/enrollment-token
   ```

   The last argument is the label the dashboard shows for this machine. The token
   is valid for ten minutes and works once.

3. For Pi sessions, install the extension and start Pi, or run `/reload` in a
   Pi session that is already open:

   ```sh
   pi install npm:@starsong/starchoir-agent
   ```

   The session appears in the dashboard within a few seconds.

4. To start sessions from the dashboard, restart the coordinator with launching
   enabled:

   ```sh
   STARCHOIR_ORIGIN=https://coordinator.example.ts.net STARCHOIR_LAUNCH_SESSIONS=on starchoir start
   ```

   Select **New session** beside the sidebar search, choose a harness and a
   working directory, and select **Start in tmux**. Pi is the default harness
   and needs `pi` on the coordinator's `PATH`. Claude Code, Codex, Gemini CLI,
   Mistral Vibe and Antigravity are offered when their CLIs (`claude`, `codex`,
   `gemini`, `vibe-acp`, `agy`) are on the `PATH`, next to the coordinator's
   Node.js, or in `~/.local/bin`.

## Add another machine

On the coordinator host, write a new token and copy it to the other machine over
SSH, into a private directory:

```sh
starchoir enroll-token ~/.local/state/starchoir/enrollment-token
ssh my-laptop 'mkdir -m 0700 -p ~/.starchoir-enroll'
scp -p ~/.local/state/starchoir/enrollment-token my-laptop:.starchoir-enroll/
rm ~/.local/state/starchoir/enrollment-token
```

On the other machine:

```sh
npm install -g @starsong/starchoir-agent
starchoir-enroll https://coordinator.example.ts.net ~/.starchoir-enroll/enrollment-token my-laptop
rm ~/.starchoir-enroll/enrollment-token
```

Then install the Pi extension there as above, start the launcher so the
dashboard can start sessions on that machine, or both:

```sh
starchoir-launcher
```

The launcher offers the harness CLIs it finds, and needs no Pi.
[Enrolling machines](machines.md) and [launching sessions](launching.md) cover
both in detail.

## Next steps

- [Run the coordinator as a service](service.md) so it starts with the host.
  Services use `starchoir serve`, which never prints the token.
- Read the [security model](security.md). Access to the dashboard lets agents
  act with their users' permissions on every enrolled machine, so treat the
  admin token like shell access.
- Turn on push notifications in **Settings > Notifications** to hear about
  questions while the dashboard is closed.
