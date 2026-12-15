# Working with sessions

Open a session from the list to read its conversation and work with it. The
conversation shows user and assistant messages, tool calls grouped into compact
runs that expand on click, and image previews from tools. Scroll to the top, or
choose **Load older messages**, to page back through a Pi conversation.

![A Codex session with tool-call runs and the composer](assets/screens/session.webp)
A busy Codex session. Tool calls collapse into runs; below the composer are the model, thinking level, delivery mode and context use.

## Sending messages

The composer at the bottom sends to the session. Its delivery selector chooses
how:

- **Prompt** starts a new turn when the session is idle.
- **Steer** redirects the turn that is running, where the harness supports it
  (Pi, Claude Code and Codex).
- **Follow-up** waits until the current turn ends.

On a desktop, Enter sends and Shift+Enter adds a line. On a phone, Return adds a
line and only the send button sends.

Messages you send while a session is busy or disconnected wait in a queue above
the composer, and go out in order when the session can take them. Unsent entries
can be edited, or recalled into the composer with **Recall**. A message that has
reached the session cannot be recalled.

Starchoir never resends a message automatically. If a delivery is uncertain,
because the connection dropped at the wrong moment, the entry is marked
uncertain and holds the queue until you check the session and decide. Reloading
the page does not resend it either.

### Slash commands

Type `/` at the start of the composer to list the commands a Pi session offers:
extension commands, prompt templates and skills, plus `/compact`, `/reload` and
`/quit`. Choose one, add arguments on the same line, and confirm. Commands need
an idle session. Unknown commands are rejected instead of being sent to the model
as text. In every harness, `/wf:<name>` [runs a saved workflow](workflows.md#run-a-workflow),
and with session launching on, `/thread` [starts a thread](threads.md).

## Questions, forms and approvals

When a session needs an answer, the dashboard shows it in the conversation and
marks the session in the list:

- Questions and forms from agents, with options, free text and notes.
- Terminal confirmations and short selections from Pi.
- Tool approvals from Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity, with
  **Deny** and **Allow once**, and **Always allow** where the harness offers it.
  **Inspect complete request** shows the full input of a long request.

![A Pi session asking a multiple-choice question](assets/screens/question.webp)
A Pi session asks how to handle repeated log headers. Answer here or in its terminal; the first answer is used.

![A Claude Code tool approval with Deny, Allow once and Always allow](assets/screens/approval.webp)
A Claude Code session asks to run a migration dry run.

![A form from an agent with a review table, a select, a toggle and a text field](assets/screens/form.webp)
A form from `ask_form`: the agent asks for a verdict on each release note entry, a tone and any further notes.

Pi sessions stay usable in their terminal. The first answer, from the terminal
or the dashboard, is the one used. Answers you type are saved as drafts until
they are submitted.

Pi questions from the `ask_user_question` tool need the
`@juicesharp/rpiv-ask-user-question` extension in a version that supports
remote answers. Dialogs that ask for credentials or for lasting trust, and custom
terminal UIs, stay in the terminal; the dashboard says so.

Turn on [push notifications](dashboard.md#notifications) to hear about questions
while the dashboard is closed.

## Model, thinking and approval mode

Below the composer are the model picker (Cmd/Ctrl+M), the thinking level
(Cmd/Ctrl+Shift+M) and, for native harnesses, the approval mode. The picker lists
only models the session can use. In Pi, model and thinking changes apply
to the next model request even while the session works. Native harnesses apply
them when the session is idle; until then the dashboard holds the choice.
[Harnesses](harnesses.md#approval-modes) explains the approval modes.

## Context and usage

The percentage next to the composer is the session's current context use: green
below 75%, amber from 75% and red from 90%. A question mark means unknown, for
example right after compaction. Its tooltip has the token counts. In Pi, select
the meter to see other model sizes or, for supported `openai-codex` models,
[change this session's context budget](harnesses.md#pi) while idle. In native
Codex, a larger context budget takes effect on the next resume.

**Usage** next to it shows the session's input, output and cache tokens, cost
estimates, and the provider account's allowance windows and reset times where
the provider reports them. Provider errors such as rate limits stay visible above
the composer until a successful response clears them.

## Session actions

The pane's header menu holds the actions that change a session. It lists only
the ones the session's harness supports:

- **Clear conversation** in an idle Pi session moves to an empty branch in the
  same session. The next turn has no prior messages or summary. The model,
  thinking level, name, labels, threads and dashboard draft stay in place.
  The earlier branch remains in Pi's session tree. Reload older Pi extensions
  to enable this action. It does not run `/new`.
- **Start new conversation** on supported native bridges creates a different
  conversation in the same terminal. It does not clear the current one in place.
- **Compact context** compacts the conversation (Pi, Claude Code and Codex).
- **Reload extensions** reloads a Pi session's extensions. Native sessions have
  **Reload bridge** instead, which restarts the bridge process with the installed
  version and keeps the conversation.
- **Detach from dashboard** disconnects a Pi session from the dashboard; it keeps
  working in its terminal, and `/starchoir connect` there reconnects it.
- **End session** asks the harness to shut down gracefully. It needs an idle
  session with no open question. **Force quit** stops it regardless.
- **Delete from coordinator** removes an offline conversation and its records
  from the coordinator. The harness's own session files stay, and the
  conversation comes back if it reconnects.

**Session details** holds **Reload when idle** and **Restart when idle**,
**Move session** to copy a Pi session to another machine (see
[launching sessions](launching.md#move-a-pi-session-to-another-machine)),
**Organize** for the session's workspace and project, and the session's wake-ups,
linked Bretto cards and other records.

## Reload or restart many sessions

The sidebar's **Actions** menu has **Reload all sessions when idle**, to load newly
installed Pi extensions, and **Restart all sessions when idle**. With a machine
filter set, it also offers **Reload this machine when idle** and **Restart this
machine when idle**. Each request waits until its session is
idle with nothing queued, and survives closing the dashboard and restarting the
coordinator. **Actions > Manage maintenance requests** cancels requests that have
not been sent yet.

## Goals and attention

In Pi and native sessions, an agent can flag its session as needing attention,
and you can give it a goal to work toward over several turns. Both are described
in [workflows, goals and wake-ups](workflows.md).

## Resume and archive

Ended sessions stay in the list with their last messages. **Resume now** starts
them again; see [launching sessions](launching.md#resume-an-ended-session).
**Archive from sidebar** hides a session you no longer need without ending it.
