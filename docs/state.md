# Files and directories

Starchoir keeps its state in two private directories, one for the coordinator
and one for the agents on each machine. Both must belong to the user that runs
them, with mode 0700, and their files mode 0600. Keep them out of repositories,
agent session trees and synced folders, and fix permissions rather than relaxing
them: Starchoir refuses to start with insecure files.

## Coordinator state

`~/.local/state/starchoir`, or `STARCHOIR_STATE_DIR`:

| File | Contents |
| --- | --- |
| `coordinator.sqlite` | Machines, session metadata, the last 30 entries per conversation, command and audit records, labels, workspaces, workflows, channels and wake-ups |
| `admin-token` | The admin token. Delete it and restart to create a new one |
| `push-vapid.json` | Keys for push notifications, created when first needed |
| `server.lock/` | Present while a coordinator runs; prevents a second one on the same state |
| `libreoffice-profile/` | LibreOffice profile for `.doc` and RTF previews |

Only one coordinator may use a state directory.

## Agent state

`~/.local/state/starchoir-agent` on each machine, or `STARCHOIR_AGENT_DIR`:

| File | Contents |
| --- | --- |
| `machine.json` | The machine's ID, coordinator address and private key |
| `pending-key.pem` | Present only during enrollment |
| Ledger database | Records of received commands, so none runs twice |
| `native-credentials/` | Gemini CLI credentials stored with Provider login |
| `logs/` | Terminal output of launched native sessions |
| `claw.json` | OpenClaw target for Pi's `claw` tool, if configured |

Pi processes and native bridges on the machine share this directory. Never copy it
to another machine.

## Other locations

| Path | Used by |
| --- | --- |
| `~/.openclaw/starchoir` | The OpenClaw plugin |
| `~/.local/state/starchoir-link` | The coordinator link |
| `~/.config/ccrider/sessions.db` | ccrider's index, read for search and handoffs |

## Service templates

The [`deploy/`](../deploy) directory has examples to copy and edit:

| File | Purpose |
| --- | --- |
| [`starchoir.service`](../deploy/starchoir.service) | systemd user unit for the coordinator |
| [`net.example.starchoir.plist`](../deploy/net.example.starchoir.plist) | launchd agent for the coordinator on macOS |
| [`starchoir-launcher.service`](../deploy/starchoir-launcher.service) | systemd user unit for the launcher on an agent machine |

[Running as a service](service.md) explains their settings.

## Retention

| Data | Kept for |
| --- | --- |
| Offline sessions in the list | 30 days |
| Command and audit records | 90 days |
| Conversation content | Last 30 entries per conversation; the rest in memory only |
| Channel events | 30 days after they were last seen |
| Uploads | 24 hours, unfinished ones ten minutes |
| Secret files | One hour by default, up to seven days |

Pruning runs automatically. These are retention windows, not secure erasure:
backups and database pages can still hold older data.
