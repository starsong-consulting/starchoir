# Command line

Three commands ship in the npm packages: `starchoir` in `@starsong/starchoir`, and
`starchoir-enroll` and `starchoir-launcher` in `@starsong/starchoir-agent`. Pi
sessions also get the `/starchoir` command.

## starchoir

Runs the coordinator and manages machines and channels. The management commands
work against the same state directory, also while a coordinator is running.

```text
starchoir <command>
```

| Command | Purpose |
| --- | --- |
| `start` | Run the coordinator in a terminal. On the first start, print the admin token once and open the dashboard |
| `serve` | Run the coordinator without printing the token or opening a browser, for services |
| `enroll-token <output-file>` | Write a one-time machine enrollment token, valid for ten minutes |
| `machines` | List enrolled machines as JSON: ID, label and whether revoked |
| `revoke <machine-id>` | Revoke an enrolled machine |
| `channels` | List channels as JSON |
| `channel-save <json>` | Create or update a channel |
| `channel-delete <channel>` | Delete a channel with its events and sources |
| `channel-token <channel> <source> <alertmanager\|generic> <output-file>` | Create a webhook source and write its token |
| `help`, `--help`, `-h` | Print usage and the state directory |

### start and serve

Both run the same server, configured by [environment variables](environment.md).
`start` prints the admin token only on the start that created it, and only to an
interactive terminal; later starts print the token file's path. It then opens
`STARCHOIR_ORIGIN` with `xdg-open` or `open`. `serve` prints neither.

```text
--host <ip> --dangerously-expose-to-network
```

listens on `<ip>` instead of `127.0.0.1`. `--host` takes an IP address. Any
address other than `127.x.x.x` or `::1` is refused without the second flag, and
prints a warning on every start with it. See
[remote access](remote-access.md#listening-beyond-loopback).

Ctrl+C or SIGTERM stops the coordinator cleanly, which prints
`Starchoir stopped cleanly.`

### Output files

`enroll-token` and `channel-token` create a new file with mode 0600. Its directory
must belong to you with mode 0700; the coordinator's state directory qualifies.
An existing file is not overwritten.

### Channels

`channel-save` takes a JSON object. An existing channel with the same name is
updated, keeping the fields you leave out.

| Field | Meaning | Default |
| --- | --- | --- |
| `name` | Channel name, part of the webhook path | Required |
| `mode` | `notify` or `claim` | `notify` |
| `leaseMinutes` | Claim lease, 1 to 1440 | 30 |
| `escalateMinutes` | Minutes before an unhandled critical event is pushed, 0 to 1440; 0 turns it off | 10 |
| `defaultRoles` | Roles for events that match no rule, up to 8 | None |
| `rules` | Up to 32 rules: `{"match": {"label": "value"}, "roles": ["role"]}` | None |
| `workflow` | Name of a triage workflow | None |
| `workspaceId` | Workspace the channel belongs to | Default workspace |

The built-in `starchoir` channel cannot be deleted or renamed. See
[channels](channels.md).

### Exit codes

0 on success, 2 for usage errors such as an unknown command or a missing
argument, 1 when an operation fails. Failures print a generic message without
secret details; check the arguments, configuration and file permissions.

## starchoir-enroll

```text
starchoir-enroll <origin> <protected-token-file> <machine-label>
```

Enrolls this machine with the coordinator at `<origin>`, using a token written by
`starchoir enroll-token`. The origin must be HTTPS, except `http://127.0.0.1`,
`http://[::1]` or `http://localhost`. The token file must belong to you with mode
0600 in a mode 0700 directory. The machine's key and configuration go to
`machine.json` in the agent state directory, and an existing `machine.json` stops
enrollment. Run it in a terminal, not inside an agent session. See
[enrolling machines](machines.md).

## starchoir-launcher

```text
starchoir-launcher
```

Connects with this machine's identity and starts and resumes sessions that the
dashboard asks for, and runs provider sign-ins. It takes no arguments and is
configured through the environment: `STARCHOIR_AGENT_DIR`, the
`STARCHOIR_<HARNESS>_BIN` overrides, `STARCHOIR_PI_EXECUTABLE`,
`STARCHOIR_TMUX_EXECUTABLE` and `PATH`. It exits if the machine is not enrolled,
on Windows, or when `STARCHOIR_LAUNCH_SESSIONS=off`. See
[launching sessions](launching.md#the-standalone-launcher).

## /starchoir in Pi

| Command | Effect |
| --- | --- |
| `/starchoir status` | Show the connection state |
| `/starchoir connect` | Connect a disconnected session, or retry after a refused connection |
| `/starchoir reconnect` | Close the connection and retry immediately |
| `/starchoir disconnect` | Disconnect and stop sharing this session's content |

The extension also adds `/goal`; see [goals](workflows.md#goals).
