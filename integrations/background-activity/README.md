# Optional Pi owner adapters

These patches are for review against the standalone `background` extension and the pi-subagents 0.90.0 npm bundle. They are not applied by the build or installer.

A successful `background run` returns before the command exits. Its watcher knows which jobs are running; `/bg` can also list other sessions' jobs, and a `pi-background` message may be a pattern match rather than an exit. Neither the terminal status line nor the message stream is a session-scoped lifecycle API. Pi-subagents' `status` RPC projects workers, not armed `bg_wait` subscriptions. Its separate `pi-subagents/background-work` provider API lets providers participate in waits; it does not expose the subscription manager or automatically register the shell watcher.

The bridge emits `starchoir:background-snapshot:v1` with a fresh `{ sessionId, shellJobs: 0, asyncRuns: 0, subscriptions: 0 }` on the local Pi event bus when producing a negotiated summary. Each owner synchronously fills only its fields from current in-memory records. `sessionId` is Pi's session UUID; pi-subagents may internally key records by session file. Replaced-session records, retained terminal jobs and foreign adopted jobs are excluded. No commands, transcripts, paths or job identities are requested.

Without an adapter the corresponding counts are absent from the indication. Blocking calls to `bg_wait` (default tool name) and `background({action:"wait"})` are observed directly via Pi's tool execution events and do not need these patches. Normal tool completion, including errors, removes the call, and `agent_settled` clears outstanding calls on abort. Neither projection changes Pi's idle state, delivery mode, or command permissions.

## Owner installation and verification

Use one or both adapters, according to which extensions the Pi host uses. In a clean **staging copy** of each owner package, set `adapters` to the absolute path of this `integrations/background-activity` directory. Run the matching commands from the owner root:

```sh
# Standalone background extension (index.ts beside watch.ts)
git apply --check "$adapters/background.patch" && git apply "$adapters/background.patch"
```

```sh
# pi-subagents package root, not its parent node_modules directory
test "$(node -p "require('./package.json').version")" = 0.90.0 &&
  git apply --check "$adapters/pi-subagents-0.90.0.patch" &&
  git apply "$adapters/pi-subagents-0.90.0.patch"
```

If a check fails, stop and port the listener to the matching owner source; don't force a hunk onto a different watcher or bundle. For permanent uptake, carry the listener in the owner's source and ship it through that extension's normal release/install process. Replacing an npm bundle on upgrade replaces its local patch too.

Before rollout, load the staged owners and bridge together in a disposable Pi session against a test coordinator. Start a shell job, then an async subagent run or nonblocking `bg_wait` subscription. Confirm the owning session shows Background while idle and a second session does not. Let each complete or cancel the subscription and check that the indication clears. A blocking wait shows Background wait while the parent is executing the wait. Commands and approval settings should remain unchanged. To roll back, restore the unpatched owner artifact and load it on the next session start. No coordinator-side adapter installation is needed.
