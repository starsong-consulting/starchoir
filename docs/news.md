# Starchoir news

## 0.6.0: Follow threads, review mail and work in preview tabs

December 15, 2026

**Follow a task across threads.** The path above the composer links back to
each parent. A child can ask its parent a question before interrupting you.
The parent can answer it or pass it on, and you can still answer in the child.
A thread that finishes its assignment without reporting can send its last reply
after its background jobs finish. [How threads report](threads.md#threads)

**Keep a file beside the conversation.** Open a [preview](files.md#previews)
as a tab, move it to a separate window and bring it back. Refresh when the
session reports that the file changed. Mention another session in a comment,
attach a file or start a comment at the current playback time. For notes the
agent can edit too, open the [scratchpad](files.md#scratchpad).

**Review mail from the dashboard.** If you run Agent Mail alongside Starchoir,
connect its [local operator bridge](environment.md) and open the envelope in the
sidebar. Check the actual recipients of a held message before you confirm a send.
You can also decide who may read drafts, review new agents and search recent
activity. Turn on [approval alerts](dashboard.md#agent-mail) separately on each
device. The notification opens a review without sending anything. To let one
session send directly, choose the account, recipient and duration under
**Session details > Manage > Agent Mail**. Direct sends skip review.

**Choose how Pi works.** A repository can offer [profiles](workflows.md#repository-profiles)
for a session or its threads. Under **Settings > Providers**, choose the host
before saving a Pi API key. Existing OAuth logins stay in place.

**Keep the session, start with an empty context.** In an idle Pi terminal
session, choose [Clear conversation](sessions.md#session-actions). Your next
message starts an empty branch with the same model and thinking level. The old
branch stays in Pi history, and your dashboard draft stays in the composer.

**Peer messages wait through compaction.** The receiving Pi agent saves waiting
messages locally. If Pi stops before handoff, reopen the same conversation on
the same machine to resume delivery. If handoff already started and the outcome
is unknown, check the conversation before sending again.

**Open a thread where it started.** Select a [thread card](threads.md#where-threads-appear)
in the parent conversation or drag it to the edge of a pane for a split. You can
also open a session from the sender's name on a verified coordinator message.

[Upgrade from 0.5](upgrading.md#upgrading-from-05). Agent Mail is optional.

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
