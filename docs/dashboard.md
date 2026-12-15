# The dashboard

The dashboard is the web app the coordinator serves. It works in desktop and
phone browsers, and can be installed to a phone's home screen. This page covers
its layout and navigation; [working with sessions](sessions.md) covers what you
do with a session.

## Signing in

Sign in with the admin token. A login lasts eight hours, or 30 days if you choose
to stay signed in, and survives coordinator restarts. **Log out** ends it.
Deleting the `admin-token` file and restarting the coordinator creates a new
token and signs out every browser.

## The session list

The sidebar lists every session from every enrolled machine. Each row shows the
session's name, its machine as a colored icon, its harness and its state.
Sessions that need you, with a question, an approval or an attention flag, are
marked. Disconnected sessions are greyed out but stay
listed with their last messages.

At the top of the sidebar:

- A switch between **Recent**, **Labels** and **Projects** views.
- Quick filters for **Online**, **Waiting**, **Busy** and **Idle** sessions.
- A machine filter, behind the funnel icon next to the session count.
- The search field, which searches session names, folders, machines and recent
  messages and tool output, including from offline sessions.
- **New session**, which [starts a session](launching.md#start-a-session).

**Recent** sorts by the latest real activity: a reply, a finished turn, a
question. Newly launched sessions stay pinned at the top, marked New, until you
open them. The list is grouped into recently active, today, yesterday, the last
7 and 30 days, and older; **Settings > General > Group sessions by recent
activity** turns the grouping off.

**Archive from sidebar** hides a session without stopping it or deleting its
history; search and Jump still find it.

## Jump

**Cmd/Ctrl+K** opens Jump, a fuzzy finder over session titles, IDs, directories
and machines across all hosts, and your saved links (**Settings > Links**).
Space-separated words can match different fields. Jump ranks sessions you use
often and recently higher.

On a phone, tap the Jump icon in the top bar. With the search field empty,
you see online sessions in the order you last opened them. Type to include
offline sessions and saved links. Choose **Send to Dispatcher** to send the
text as a request even when there are search results. When the dialog says
**Enter sends to the Dispatcher**, pressing Enter sends the request instead
of opening a result. [How the Dispatcher responds](threads.md#the-dispatcher).

## Labels and projects

Labels are shared colored tags. Set one from a session's pane menu with **Set
label**, where **Manage labels** creates, renames and recolors them. The
**Labels** view groups the list by label.

Projects are nested groups for longer-running work. Assign a session under
**Session details > Organize > Project**, and arrange groups in the **Projects**
view by dragging. **Settings > Projects** manages them and offers **Copy proposal
prompt**, which gives an agent a prompt to propose a grouping for you to apply.

## Workspaces

Workspaces keep groups of sessions apart. Create one in **Settings >
Workspaces**, and move a session under **Session details > Organize** with
**Move session**. Once there is more than one workspace, the sidebar's filter
popover can show one workspace in the list. Sessions start in
**Default**; new sessions take the workspace you choose when launching, and
threads, forks and moved sessions inherit their source's workspace.

Workspaces mainly govern messages between sessions: an agent can only discover
sessions in its own workspace, and a message across workspaces waits for your
approval. See [threads and handoffs](threads.md#messages-between-sessions). They
do not limit file access or credentials.

## The Work overview

**Work** in the sidebar (Cmd/Ctrl+Shift+O or Alt+W) opens an overview of what
needs doing. It is also what you see when no session is open.

- **Running now** lists sessions that are working.
- **Needs you** has one card per session waiting on you, with the reason: approval
  needed, question waiting, needs attention, provider issue, waiting for input,
  ready for review, thread report, goal blocked or paused, or an unsent draft.
  Cards open the session, reply in place, or dismiss.
- **Suggested follow-ups** lists open items that agents recorded for you.
- **Scheduled** lists upcoming [wake-ups](workflows.md#wake-ups), each with **Cancel**.

**Filters** narrows it by workspace, project or machine, and **Board layout**
switches between a list and columns.

![The Work overview with Needs you, Suggested follow-ups and Scheduled columns](assets/screens/overview.webp)
Four sessions need you: two questions, a Claude Code approval and a secret request. The sidebar groups sessions by recent activity.

![The Work overview in the dark theme](assets/screens/overview-dark.webp)
The same view in the dark theme.

## Panes

Sessions, threads, file previews, Work and Usage open in panes. The **+** in a
pane's header opens another session as a tab, or splits right or below. Drag a tab or a pane's
grip onto another pane to group them, or onto an edge to split; drag a divider to
resize. When space runs out, panes become tabs and split again when it returns.
A file preview opens as a tab in the pane you opened it from and moves like any
other tab. **Pop out to window** in a pane's **+** menu moves a session, thread
or preview to a browser window of its own; it closes in the original window. In
that window, **Pop in to the opening window** hands it back as a tab, and the
window closes once its last pane has gone back.
Each tab keeps its panel arrangement, sizes, session tabs and focus in this
browser profile. A short `#layout=` key in the address restores it after a
restart. Another browser opens the session without the layout. The browser
keeps the last 100 layouts until logout or removal of site data. File paths
stay in tab history. **Layout** in the sidebar (Alt+L)
rearranges open panes into columns, rows, an equal grid or one tabbed pane, and
places a session beside its threads.

## Usage

The sidebar's **Usage** panel rotates through your provider accounts' allowance
windows, with reset times, and pay-per-use spend. **Open usage in a pane** shows
weekly allowances, a chart per account with a forecast for the end of the window,
and spend over the last seven days. Readings come from the machines where the
sessions run; provider credentials never leave those machines. A missing reading
stays blank and is never shown as zero.

## Notifications

The open dashboard plays a sound when a session needs input or finishes a run of
two minutes or more. A thread that another session started does not announce
that it finished, here or by push: it reports to that parent session instead.
Questions from such threads still alert you if the parent passes them on.
**Settings > Notifications** turns sounds off and has **Test sound**.

For alerts while the dashboard is closed, choose **Enable push notifications**
there. **Notification content** chooses between a generic alert, the session
name, or a short preview of the question; previews can show on a lock screen.
**Send test alert** checks delivery. On an iPhone or iPad, push works only from
the dashboard installed to the home screen. Alerts expire after five minutes, and
clicking one opens the session it belongs to.

## Agent Mail

When the [local operator bridge](environment.md) is configured, open the envelope
in the sidebar to see the approval queue and the last 50 Agent Mail operations.
The dashboard alerts only for new pending approvals and for operations Agent Mail
denied or that failed; what a rule allows does not interrupt. Activity and pending
approvals of a session's own Agent Mail agent show as cards in that session's
timeline, at the time they happened; open one to see the queue or the review.
Token agents may be shared by several conversations and stay in the envelope's
list only. No mail content is inserted into a conversation.

Select a held message to review the sender, To, Cc, Bcc, actual delivery
recipients, body, HTML source and attachment details. HTML and links are inert.
Sending or discarding requires confirmation. Reviews expire after five minutes;
reopen a changed item. If delivery is uncertain, check the Agent Mail outbox.
Draft access requests can be denied or granted for one hour. New agents can be
rejected or approved with default rules. Use Agent Mail itself to assign custom rules.

**Session details > Manage > Agent Mail** lets you grant or revoke direct sending
for this conversation. Select an account, an exact recipient or all recipients,
and a duration: one attempt, one hour, until session reload, or until revoked.
The last option follows the same conversation across restarts. An explicit deny
still wins. Direct sends skip manual and timed review.

A session can request a rule with `mail_request_permission`, check the request ID
or list current grants with `mail_permissions`, and use `mail_send` for plain text
mail. All To, Cc and Bcc recipients need coverage. Reload older sessions to load
these tools. The sidebar queue also accepts requests from Agent Mail's CLI and
MCP. Those grants apply to everyone sharing the requesting agent token, not to
an individual Starchoir conversation. The confirmation shows which scope applies.

In **Settings > Notifications**, check **Agent Mail approvals** and save on each
device you want notified. Only new pending decisions trigger push, even if a
dashboard is in front. A tap opens the review, never a send action. No addresses,
subjects or message text appear in the push. Agent Mail also has its own
independent **Settings > Web Push**. Enabling both can give you two alerts.

## Saved input

Drafts and queued messages are saved in the browser as you type, per
conversation, and survive reloads, reconnects and logouts. A message stays saved
until the session confirms it received it. **Settings > Recovery** lists recovery
copies and saved inputs, restores them into the composer, deletes them, or
exports them as JSON. Unsent text stays on the device after logout, so clear it
on shared devices.

## Data saving

**Settings > General > Reduce data usage** keeps the open conversation live but
fetches other conversations only when you open them. Browsers that ask for data
saving turn it on by default.

## Keyboard shortcuts

**Settings > Shortcuts** lists them all. Frequently used ones:

| Keys | Action |
| --- | --- |
| Alt+Up / Alt+Down | Previous or next session in the list |
| Cmd/Ctrl+K | Jump to a session |
| Cmd/Ctrl+Shift+K | Focus the search field |
| Cmd/Ctrl+/ or Alt+D | Ask the Dispatcher |
| Cmd/Ctrl+Shift+O or Alt+W | Open the Work overview |
| Cmd/Ctrl+Shift+Enter | Back to the message input |
| Cmd/Ctrl+M | Model picker |
| Cmd/Ctrl+Shift+M | Thinking level |
| Cmd/Ctrl+Shift+U | Attach a file |
| Alt+T | New thread |
| Alt+B | Open or close the thread lane |
| Alt+Shift+Up / Alt+Shift+Down | Previous or next thread tab |
| F6 / Shift+F6 | Move focus between lanes and the sidebar |
| Alt+L | Layout menu |

On a phone, swipe right to open the session list.

![A Claude Code approval on a phone](assets/screens/phone.webp)
A Claude Code approval answered from a phone.

Mermaid code fences render as diagrams when supported. Invalid or oversized diagrams remain code.

For supported sessions, open session details and choose Scratchpad to edit shared Markdown notes. Save your changes before leaving the editor. The agent can edit the same file, and the last write wins.
