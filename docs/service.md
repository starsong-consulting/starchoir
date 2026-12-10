# Running as a service

For everyday use, run the coordinator, and the launcher on agent machines, under
your service manager. Services use `starchoir serve`, which is the same server
as `starchoir start` but never prints the admin token and does not open a
browser. All configuration comes from environment variables, listed in
[environment variables](environment.md).

Service managers do not load your shell's `PATH`, so the templates call Node and
the npm-installed bin by absolute path. Find them with:

```sh
command -v node
npm prefix -g    # the bins are in its bin/ directory
```

Nothing in the packages installs services; the templates in
[`deploy/`](../deploy) are examples to copy and edit.

## Coordinator on Linux (systemd)

Copy [`deploy/starchoir.service`](../deploy/starchoir.service) to
`~/.config/systemd/user/starchoir.service` and replace the placeholders:

```ini
[Unit]
Description=Starchoir (loopback only)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h
ExecStart=/ABSOLUTE/PATH/node /ABSOLUTE/PATH/bin/starchoir serve
Environment=STARCHOIR_ORIGIN=https://coordinator.EXAMPLE.ts.net
Environment=STARCHOIR_PORT=8787
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
KillMode=process
Restart=no
TimeoutStopSec=15

[Install]
WantedBy=default.target
```

Then enable it, and let user services run while you are logged out:

```sh
systemctl --user daemon-reload
systemctl --user enable --now starchoir
loginctl enable-linger "$USER"
```

Notes on some of these settings:

- `KillMode=process` keeps sessions that the coordinator started in tmux
  running when the service stops or restarts. With the default, stopping the
  service would kill a tmux server it created, with every session in it.
- With `STARCHOIR_LAUNCH_SESSIONS=on`, set `PrivateTmp=false`, so that your own
  terminals can attach to launched sessions on your normal tmux socket.
- `Restart=no` is deliberate. An unclean exit leaves a lock directory behind
  that should be looked at before the next start; see
  [backup and recovery](backup.md#after-a-crash).

If this is the coordinator's first start, read the admin token from
`~/.local/state/starchoir/admin-token` in a local editor, outside any agent
session.

## Coordinator on macOS (launchd)

Copy [`deploy/net.example.starchoir.plist`](../deploy/net.example.starchoir.plist)
to `~/Library/LaunchAgents/`, replace the absolute paths and the origin, and
load it:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/net.example.starchoir.plist
```

The template sets `KeepAlive` to false for the same reason as `Restart=no`
above.

## Launcher on agent machines

The [launcher](launching.md#the-standalone-launcher) lets the dashboard start
and resume sessions on a machine. Copy
[`deploy/starchoir-launcher.service`](../deploy/starchoir-launcher.service) to
`~/.config/systemd/user/starchoir-launcher.service` on that machine:

```ini
[Unit]
Description=Starchoir launcher
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h
ExecStart=/ABSOLUTE/PATH/node /ABSOLUTE/PATH/bin/starchoir-launcher
Environment=PATH=/ABSOLUTE/PATH:/usr/local/bin:/usr/bin:/bin
UMask=0077
PrivateTmp=false
KillMode=process
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=default.target
```

The launcher offers the harness CLIs it finds on this `PATH`, next to its
Node.js and in `~/.local/bin`, and launched sessions inherit the `PATH` through
tmux. Put the directories of `pi`, `claude`, `codex`, `gemini` or `agy` on it,
or set `STARCHOIR_<HARNESS>_BIN` to an absolute path. Enable it like the
coordinator:

```sh
systemctl --user daemon-reload
systemctl --user enable --now starchoir-launcher
loginctl enable-linger "$USER"
```

Restart the launcher after installing or removing a harness CLI.
