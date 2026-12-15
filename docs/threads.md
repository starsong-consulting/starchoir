# Threads and handoffs

Starchoir can split a side task into a thread, continue a conversation in
another harness, and pass messages between sessions. Threads, harness switches
and the Dispatcher start sessions, so they need [session launching](launching.md#turn-on-launching).

## Threads

A thread is a child session that belongs to a conversation. It runs on its own,
in the same directory and on the same machine, and reports back to the session
that started it.

Start one from:

- **New thread** in a session's pane menu or in its row menu in the sidebar.
- **Thread from here** on a message, which forks the conversation at that point.
- `/thread <brief>` in the composer.
- Alt+T.

The **New thread** dialog asks for a **Title** and where to **Start from**: fork
from a message or the latest message, which gives the thread the conversation so
far, or **New thread with brief**, which starts fresh with only the text you
write. Fork into another harness to continue the whole conversation there. You
can choose the thread's **Harness**, **Model** and **Thinking** level; the
defaults follow the parent. Forking in the same harness needs a harness that can
branch: Pi, Claude Code or Codex.

Agents can start threads too, with the `thread_create` tool. Their built-in
guidance tells them to work inline unless you ask for a thread.

### Where threads appear

Threads open as tabs that you can split into separate panes. In the sidebar
they nest under their root session, and the root's row shows the state of its
threads as dots. When a child thread starts, its parent conversation shows a
card with its title, status, harness and available model and thinking settings.
Click it to focus an existing pane or open a tab. Drag it to the center of a
pane for a tab or to an edge for a split. The sender's name on a verified
coordinator message works the same way when the session is available.
**Filter replies** narrows the current transcript instead. A fork also links
back to the thread from the message where it branched.

Select **Threads** at the right of the composer toolbar to see the whole family.
The menu marks the current conversation and shows each thread's harness and
status. Larger families have a search field. Use Up and Down to move through
the list, Enter to open a conversation, or Escape to close the menu.

Alt+B opens and closes the thread lane. Alt+Shift+Up and Down switch between
threads. Select the title in the pane header to rename a thread.

![A thread open in a tab beside its parent session, nested in the sidebar](assets/screens/threads.webp)
The Gemini CLI thread "v3 fixtures" open beside its parent "Firmware log parser". The sidebar nests both threads under the parent.

### Reports and messages

A thread reports its result to its parent with `thread_report`. The report
arrives in the parent as a follow-up labeled Report, is kept as the thread's
latest report, and shows in the Work overview under **Needs you** until you mark
it seen. When a turn the parent started (with the brief or a message) ends without
a report or any other message to the parent, the thread's last reply goes to
the parent as its report instead, cut
to the last 4,000 characters. Turns you start in the thread yourself are not
reported. When a thread asks a question (not a secret request, a form or a tool
approval), its parent gets the question as a message first. The parent answers it
with `thread_answer` or passes it on with `thread_answer(forward=true)`, which
sends you the usual notification. The question stays open in the thread's pane,
so you can answer it there yourself at any time; the first answer wins. Without
a connected parent you are notified right away. Parents and threads can also
message each other with `thread_message`,
and `thread_family` lists a session's parent, root, threads and siblings.

A message to an ended thread offers to resume it: the dashboard shows **Resume
now** and **Don't resume**, and resumes the thread unless you decline within ten
seconds. Ending a parent whose threads are still busy waits until they are idle,
unless you choose **End now anyway**. A thread started as ephemeral ends and is
archived once it has reported that it is done.

### Organizing threads

The **Organize** group in a session's menu has **Move under** to make a session a
thread of another, **Detach from parent**, and **Open as main session**. With a
mouse you can also drag a row onto another row, or onto **Drop here to detach**.

## Forks and the conversation tree

In Pi, Claude Code and Codex sessions, the icons in a message's header rewind to
an earlier point or fork at a user message, and in Pi also switch between
sibling branches. In Pi, the **Conversation tree** in the top bar shows the whole
tree as a searchable outline. **Jump here** moves the
session to an earlier point, and **Fork session** creates a separate conversation
from a user message. Both need an idle session. Neither restores files in the
workspace.

## Switch harness

The harness picker next to the model picker continues a conversation in another
harness, on the same machine and in the same directory. Pi, Claude Code, Codex,
Gemini CLI, Mistral Vibe and Antigravity conversations can switch to each other.
Choose the model for the new session or keep the harness default. If you choose
a model, Starchoir waits for the switch to that model before sending context.

When the source can end gracefully, the switch happens in place. The conversation
keeps its place in the dashboard and its composer, the new session starts, and
the old one ends once it is idle. Messages you send during the switch wait until
the new session is ready. **Inspect switch inputs** shows what is held, and
**Stop switch** stops it without undoing what already happened.

For an in-place switch, select **Wait for my first message before sending context**
to start the session without starting a turn. Otherwise Starchoir sends the
context as soon as the session is ready. If the source cannot end gracefully,
the picker starts a linked conversation and leaves the source running.

When switching out of Mistral Vibe, the new session receives recent shared
messages only. The full history stays in Vibe. For other harnesses the new
session receives a pointer to the source transcript and, when available, the
most recent messages. It can look up earlier details in the original transcript.
Native harnesses get tools to search and read the source; Pi reads it directly.

Pi sources need nothing extra. Some sources from other harnesses need
[ccrider](https://github.com/neilberkman/ccrider) on the machine, with the
conversation in its index. The same mechanism lets `resume_session` and the
dashboard pick up conversations that Starchoir has never seen, such as a Claude
Code session you started by hand.

## Messages between sessions

Sessions on different machines can send each other messages: to hand over a
task, ask a question or report a result. This is off by default. Turn it on per
machine in **Settings > Machines > Cross-machine messaging**; both the sender's
and the recipient's machine must be enabled. Enabled sessions can discover each
other's names and states. They cannot see each other's paths, transcripts or
files.

Agents use four tools:

| Tool | Purpose |
| --- | --- |
| `remote_sessions` | List the sessions this one can message |
| `remote_message` | Send a message, as a follow-up or a steer |
| `remote_reply` | Reply to a message received |
| `remote_message_status` | Check whether an earlier message arrived |

Addresses name the conversation, so they stay valid across reloads and resumes.
Replies reach the sender's conversation. Native sessions take messages only as
follow-ups: a busy one queues the message for its next turn, and an idle one
starts a turn labeled as a message from a peer. A queued message survives a
lost connection to the coordinator and runs after the current turn. Nothing is
resent automatically: when a message the coordinator accepted is refused or
dropped later, the sender gets a follow-up starting with `[Starchoir delivery]`.

### Across workspaces

An agent only discovers sessions in its own workspace. To let it message a
session elsewhere, use **Copy peer address** in the recipient's **Session
details > Organize** and give the address to the sender. The message then waits for your approval: a banner
**A session is waiting for your approval** opens **Approval requests**, where you
reject it, allow it once, or allow more. Requests expire after five minutes.

**Settings > Workspaces** sets standing rules from one workspace to another. Read access lets Pi sessions read shared
messages of sessions in the target workspace with `remote_history`, and
shared-file access lets them read files linked in those messages with
`remote_read_file`.

### Local intercom

Native sessions also join a local pi-intercom broker when one is running at
`~/.pi/agent/intercom/broker.sock`, and get the `intercom_*` tools.
`STARCHOIR_NATIVE_INTERCOM_SOCKET` points them at another broker, or `off`
turns this off. Intercom is a separate local channel that Starchoir's workspace
approvals do not govern.

## The Dispatcher

The Dispatcher is a Claude Code session on the coordinator host that you can ask
to act across your sessions: find the session working on something, pass an
instruction on, start a thread, archive what is finished. Ask it from the
**Ask the Dispatcher...** bar in the sidebar, from search, or with Cmd/Ctrl+/ or
Alt+D. It starts with your first question and is resumed after that. It is kept
out of the normal session list; **Open the Dispatcher session** shows it.

On mobile, you can also send the query in **Jump** to the Dispatcher. Asking
leaves your current pane open. The Dispatcher can finish silently, send a short
answer or invite you to open its session for details. Each result belongs to one
request and arrives after the response turn ends. When the Dispatcher resumes
a session for you, it can open that session or notify you that it is ready.

The Dispatcher needs session launching, the coordinator host enrolled as a
machine, and Claude Code installed and signed in there.

When the Dispatcher passes on something you asked for in your latest dashboard
message, the coordinator checks that and marks the message as an operator relay,
so the recipient can treat it as your request. Messages it sends on its own
initiative go out as ordinary peer messages. It can also archive, move and
rename any session on your behalf, and it is told about channel events whose
subscribers have ended.
