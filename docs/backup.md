# Backup and recovery

## Backups

Stop the coordinator cleanly, then copy its whole state directory,
`~/.local/state/starchoir`, to an encrypted location only you can read. Do not
copy only the SQLite file while the coordinator runs, because recent changes may
still sit in its write-ahead log; a SQLite-aware online backup works instead.

The backup contains the admin token, session metadata and recent conversation
content, so protect it and let old backups expire. Include `push-vapid.json`, or
browsers have to enable push notifications again after a restore.

Agent machines need no backup. A machine that loses its state enrolls again.

## Restarts

A clean stop (Ctrl+C, SIGTERM, `systemctl --user stop starchoir`) disconnects
agents, finishes background work within a few seconds, and removes the lock. On
the next start, browser logins are still valid, sessions show as offline until
their agents reconnect, and commands that were in flight are marked uncertain.
Nothing is resent.

Sessions that the coordinator started in tmux keep running while it is stopped,
provided the service uses `KillMode=process`.

## After a crash

An unclean exit leaves the `server.lock` directory in the state directory, and
the coordinator refuses to start while it exists. This protects the database
from two coordinators. Check that no coordinator process is still running, then
remove only that empty directory and start again:

```sh
pgrep -af 'starchoir (start|serve)'
rmdir ~/.local/state/starchoir/server.lock
```

An error during startup can leave the lock on purpose; fix the cause before
removing it.

## Uncertain commands

When the dashboard reports a message or control as uncertain, it could not
confirm whether the session received it. Look at the session, in the dashboard or
its terminal, to see whether it acted on it. If you still want the action, send it
again yourself. Starchoir never replays it. Abort is best effort and does not
undo what the session already did.

Machines with clocks far apart can reject commands as expired; keep clocks
synchronized.

## Rotate credentials

To rotate the admin token, stop the coordinator, delete `admin-token`, and start
it again.
`starchoir start` shows the new token; with `serve`, read it from the file. Every
browser is signed out.

To rotate a machine's key, run `starchoir revoke <machine-id>`, stop or reload its
agents, remove its `machine.json` outside any agent session, and enroll it again
with a new token.

## Restore

To restore an older backup, stop the coordinator and every Pi session and native
session on all machines first. After the restore, start the agents again so that
they register fresh, and look at any work that was uncertain. Revoke and re-enroll
machines whose keys may have leaked.

## Incidents

If you suspect misuse, stop the proxy or the coordinator, revoke the affected
machines, rotate the admin token and any exposed secrets, and check what agents
did in their terminals and tools before you resume.
