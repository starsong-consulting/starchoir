# Starchoir news

## 0.5.0: Pair a computer and give workers different jobs

December 14, 2026

You can now connect a laptop without copying an enrollment token between
machines. Open **Settings > Machines > Starchoir Voice**, run the pairing
command on the laptop and compare the two codes. Approve only a coordinator
you trust to run commands as your user. [Pair your computer](machines.md#pair-a-local-computer-with-starchoir-voice).

**Give each worker just the instructions it needs.** A lead can ask one
thread to implement a change and another to investigate a dependency. Pick a
model and a short set of instructions for each role, decide how many workers
can run at once and read their reports in the parent session. Profiles start
off. [Try a lead in one session](workflows.md#try-a-lead-in-one-session).

**Review several files in one reply.** Open a preview, select **Reply** and
leave a comment. Move to another file from the same session and repeat.
**Review others** shows the batch before you send it. Markdown previews now
resolve relative links beside the document, and files without a familiar
extension can open as plain text. [Review files](files.md#previews).

**Pick up where you left off.** Each browser tab remembers its own
[layout](dashboard.md#panes) after a restart. On a phone, [Jump](dashboard.md#jump)
starts with recently opened sessions. In Pi, the [context meter](harnesses.md#pi)
offers a larger window when the local Codex catalog lists one for your model.

[Upgrade from 0.4](upgrading.md#upgrading-from-04). Update the coordinator
first, then the agent packages. Existing machines stay enrolled.

## 0.4.0: Mistral Vibe joins the dashboard

December 12, 2026

Install `vibe-acp` on a launch machine and sign in through the browser to
start [Mistral Vibe](harnesses.md#mistral-vibe) sessions. You can choose a
model, queue a follow-up and resume a saved conversation after its first turn.

Each pane now has its own [thread picker](threads.md). When a notification
points to a conversation you already have open, Starchoir looks for that
pane across dashboard windows before opening another one.

See the [full changelog](https://github.com/starsong-consulting/starchoir/blob/main/CHANGELOG.md) for all releases and fixes.
