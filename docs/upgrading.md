# Upgrading

## Update Starchoir

Back up the coordinator's state directory first; see
[backup and recovery](backup.md#backups). Then update the coordinator and restart
it:

```sh
npm install -g @starsong/starchoir@latest
systemctl --user restart starchoir
```

On each agent machine, update the agent package. For Pi, through Pi:

```sh
pi install npm:@starsong/starchoir-agent
```

For the launcher, `starchoir-enroll` and `starchoir-voice`:

```sh
npm install -g @starsong/starchoir-agent@latest
systemctl --user restart starchoir-launcher
```

Running Pi sessions load the new extension when they reload. Run `/reload` in
idle sessions, or use **Actions > Reload all sessions when idle** in the
dashboard. Native sessions keep the bridge they started with until they are
resumed or reloaded, so upgrade the coordinator before starting new native
sessions.

Pi versions are not checked; features that need a newer Pi or agent appear once
the session advertises them. The database has no downgrade path, so keep the
backup until the new version has run for a while.

The [changelog](../CHANGELOG.md) lists changes between versions.

## Upgrading from 0.4

Update the coordinator to 0.5.0 first. Then update the agent package on each
machine, restart any standalone launchers, and reload idle Pi extensions and
native bridges. If you use OpenClaw, update its Starchoir plugin to 0.1.6 for
the new tool definitions.

- Existing machine keys still work. [Voice](machines.md#pair-a-local-computer-with-starchoir-voice)
  is an alternative for new enrollments. Do not remove an existing key to upgrade.
- [Agent profiles](workflows.md#agent-profiles) start disabled. Before enabling
  a lead profile, check that its worker models are available on the launch machine.
- The [Pi context selector](harnesses.md#pi) needs a matching entry in the local
  Codex model catalog. Auto keeps the model's normal budget.
- If you automate dashboard launches, allow at least five seconds between starts
  and no more than 25 starts in a rolling three-minute window.

## Moving from a PiRC install

Starchoir was published before as PiRC (Pi Remote Coordinator), and development
builds in between used the name Conning. Existing installs keep working after
the upgrade. What changed:

| Item | Before | Now |
| --- | --- | --- |
| Coordinator | Source checkout, `apps/coordinator/dist/cli.js` | `@starsong/starchoir`, `starchoir` |
| Agent package | `packages/pi-extension` from a checkout | `@starsong/starchoir-agent` |
| Enrollment command | `pi-remote-enroll` | `starchoir-enroll` |
| OpenClaw plugin ID | `pi-remote` | `starchoir` |
| Environment variables | `PI_REMOTE_*`, `PIRC_*`, `CONNING_*` | `STARCHOIR_*` |
| Coordinator state | `~/.local/state/pi-remote-coordinator` | `~/.local/state/starchoir` |
| Agent state | `~/.pi/remote-coordinator` | `~/.local/state/starchoir-agent` |
| OpenClaw state | `~/.openclaw/pi-remote` | `~/.openclaw/starchoir` |
| Coordinator link state | `~/.local/state/pi-coordinator-link` | `~/.local/state/starchoir-link` |
| systemd unit | `pi-remote-coordinator.service` | `starchoir.service` |
| launchd label | `net.example.pi-remote-coordinator` | `net.example.starchoir` |

Old environment variable names apply while the new name is unset.

The coordinator moves its own state: `starchoir start` and `serve` rename the old
directory to `~/.local/state/starchoir` when the new one does not exist and no
running coordinator holds the old one, and leave a symlink behind. An explicit
`STARCHOIR_STATE_DIR` is used as it is.

Agents do not move their state, because several processes share it. An existing
`~/.pi/remote-coordinator` stays in use as long as
`~/.local/state/starchoir-agent` does not exist. To move it, stop every Pi session
and native session on the machine, then:

```sh
mv ~/.pi/remote-coordinator ~/.local/state/starchoir-agent
```

The same applies to the OpenClaw and coordinator link directories.

To switch a service to the npm package, install `@starsong/starchoir`, stop and
disable the old unit, install [`starchoir.service`](service.md) with your existing
environment values, and start it. On agent machines, install the agent package
with Pi, remove the checkout path from Pi's packages, and `/reload`. Existing
enrollments stay valid. In OpenClaw, enable the `starchoir` plugin and channel in
place of `pi-remote`, including in plugin allowlists.

Browsers keep their drafts, layouts and settings; the dashboard moves them on
first load.

## Running from source

The build depends on `@starsong/agentic-toolkit`, which is not public yet, so a
public clone cannot run `npm ci`. The npm packages bundle what they need and
install without it. With access to the toolkit:

```sh
npm ci
npm run build
node apps/coordinator/dist/cli.js serve
```

Run it from the checkout root, which serves `apps/web/dist`. The checkout's CLI
takes the same commands as `starchoir`, `node packages/pi-extension/dist/enroll.js`
replaces `starchoir-enroll`, and `pi install /path/to/starchoir/packages/pi-extension`
installs the extension. [CONTRIBUTING.md](../CONTRIBUTING.md) covers development.
