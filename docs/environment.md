# Environment variables

Starchoir is configured entirely through environment variables. Set them in the
shell for `starchoir start`, or in the service file for `serve` and the launcher.
Restart the process after a change.

## Coordinator

| Variable | Default | Meaning |
| --- | --- | --- |
| `STARCHOIR_AGENT_MAIL_KEY_FILE` | Unset (off) | Path to a private 0600 file with a dedicated random 32-byte key as lowercase hex. Set `AGENT_MAIL_STARCHOIR_KEY_FILE` on the local Agent Mail service to the same protected key. This lets dashboard administrators review and release mail and manage direct send permissions. Sessions can request permission and send with a grant. Keep untrusted agents under separate OS accounts. |
| `STARCHOIR_AGENT_MAIL_PORT` | `8025` | Agent Mail operator bridge on `127.0.0.1` only. Restart both services after setup. |
| `STARCHOIR_ORIGIN` | `http://localhost:8787` | The exact HTTPS origin browsers and agents use, without path, query or credentials |
| `STARCHOIR_PORT` | `8787` | Port the coordinator listens on |
| `STARCHOIR_VOICE_ORIGIN` | Same as `STARCHOIR_ORIGIN` | Optional separate HTTPS origin for [Voice pairing and agent traffic](machines.md#pair-a-local-computer-with-starchoir-voice), never dashboard access |
| `STARCHOIR_LOCAL_AGENT_ORIGIN` | Off | `http://127.0.0.1:<port>`, a second address for agents on the coordinator host; see [remote access](remote-access.md#agents-on-the-coordinator-host) |
| `STARCHOIR_STATE_DIR` | `~/.local/state/starchoir` | Database, admin token and lock |
| `STARCHOIR_LAUNCH_SESSIONS` | Off | `on` lets the dashboard start and resume sessions, threads and the Dispatcher |
| `STARCHOIR_LOCAL_LAUNCH_SESSIONS` | On | `off` launches only on other machines, never on the coordinator host |
| `STARCHOIR_NAME` | Short host name | Name the dashboard shows for this coordinator |
| `STARCHOIR_WEB_DIR` | The packaged dashboard | Directory of the built dashboard, for source checkouts |
| `STARCHOIR_CCRIDER_DB` | `~/.config/ccrider/sessions.db` | [ccrider](https://github.com/neilberkman/ccrider) index that search includes when the file exists; empty turns it off |
| `STARCHOIR_CCRIDER_BIN` | `ccrider` | ccrider executable, run every 30 minutes at idle priority to sync the index |
| `STARCHOIR_SOFFICE` | `soffice` | LibreOffice, used to preview legacy Word (`.doc`) and RTF files |

The coordinator also reads the launch variables below when it launches sessions on
its own host.

## Agents and launchers

These apply to the Pi extension, the launcher and native sessions on a machine.

| Variable | Default | Meaning |
| --- | --- | --- |
| `STARCHOIR_AGENT_DIR` | `~/.local/state/starchoir-agent` | Machine key, configuration and command ledger |
| `STARCHOIR_CONTENT` | On | `off` shares metadata only: no live content, file previews, uploads, dashboard questions or secret requests |
| `STARCHOIR_LAUNCH_SESSIONS` | On, except on Windows | `off` refuses launch and resume requests on this machine |
| `STARCHOIR_PI_EXECUTABLE` | `pi` | Pi executable name or absolute path for launches |
| `STARCHOIR_TMUX_EXECUTABLE` | `tmux` | tmux executable name or absolute path |
| `STARCHOIR_CLAUDE_BIN` | Found on `PATH` | Absolute path to `claude` |
| `STARCHOIR_CODEX_BIN` | Found on `PATH` | Absolute path to `codex` |
| `STARCHOIR_GEMINI_BIN` | Found on `PATH` | Absolute path to `gemini` |
| `STARCHOIR_VIBE_BIN` | Found on `PATH` | Absolute path to `vibe-acp` |
| `STARCHOIR_AGY_BIN` | Found on `PATH` | Absolute path to `agy` |
| `STARCHOIR_NATIVE_PEERS` | On | `0` removes the messaging and thread tools from native sessions |
| `STARCHOIR_AGENT_LIMITS` | On, on Linux with systemd | `off` runs launched sessions without a resource limit |
| `STARCHOIR_AGENT_SHARE` | `80` | Percent of the machine's CPU and memory each launched session may use |
| `STARCHOIR_NATIVE_INTERCOM_SOCKET` | `~/.pi/agent/intercom/broker.sock` if present | Local pi-intercom broker for native sessions; `off` turns it off |

Without an override, a native harness CLI is found in the absolute directories on
`PATH`, next to the running Node.js, or in `~/.local/bin`. See
[harnesses](harnesses.md#where-native-clis-are-found).

Sessions launched in tmux receive `PATH`, `STARCHOIR_AGENT_DIR`,
`STARCHOIR_CONTENT`, `STARCHOIR_LAUNCH_SESSIONS`, `PI_CODING_AGENT_DIR` and
`PI_CODING_AGENT_SESSION_DIR` from the launcher, plus `XDG_RUNTIME_DIR` and
`DBUS_SESSION_BUS_ADDRESS` for the resource limit scope and the native messaging
variables. Everything else comes from the tmux server's environment.

## Coordinator link

| Variable | Default | Meaning |
| --- | --- | --- |
| `STARCHOIR_LINK_DIR` | `~/.local/state/starchoir-link` | State of the [coordinator link](../packages/coordinator-link/README.md) |

## Older names

Variables from before the rename, `PI_REMOTE_*`, `PIRC_*` and `CONNING_*`, still
apply when the `STARCHOIR_*` variable of the same name is unset. Rename them when
convenient.
