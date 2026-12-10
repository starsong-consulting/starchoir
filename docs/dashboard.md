# Dashboard

The browser interface: the session list, labels and search, notifications, input
recovery, panes, the composer, keyboard navigation and message rendering. Session
controls and agent tools are described in [sessions.md](sessions.md), files and
secrets in [files.md](files.md).

## Summary

- Instant conversation switching from a bounded tab-memory cache (20 sessions,
  8 MiB). Fresh snapshots avoid immediate refetches; background ETag validation
  transfers full content only when it changes. No disk/localStorage cache.
- Shared colored conversation labels with sidebar swatches and a Labels view.
  Unlabeled conversations appear first; each section keeps the usual session ordering.
  Label sections can be collapsed, with their state remembered in the current browser.
  Responses and attention milestones update recency; user input does not. The sidebar
  keeps its physical scroll position through updates, reordering and drawer changes.
  Assign, create, rename or recolor labels through the tag button beside the session ID.
  Existing labels are directly selectable; swatches show initials with readable contrast,
  using 22 preset colors or a custom color picker.
- Topic search across session names, folders, machine labels and shared recent
  messages/tool output. Matching work is shown newest first, with snippets;
  retained offline history is included. No private session files are scanned.
- Durable device-local message drafts, all queued delivery modes, recovery copies,
  and questionnaire answers/notes. Unsent input requires explicit deletion;
  browser message copies are removed only after Pi confirms receipt.
  Delivery modes are preserved; prompts wait for Pi to be idle with no pending messages.
  No server-side offline message queue or automatic resend of unconfirmed commands.
- Swipe right in the workspace to open the session list. Vertical scrolling, text editing and horizontally scrolling content retain their native gestures. A fixed top navigation keeps the sessions toggle reachable while reading a session. With a compatible `rpiv-ask-user-question` extension, pending questionnaires can be answered or declined in the browser ([setup](sessions.md#questions-from-pi)). The terminal remains available; the first completed answer wins.

## Notifications

The focused dashboard plays a sound for in-page attention alerts, including when
another session needs input or finishes a run of at least two minutes. Use
**Settings > Notifications** to turn sounds off or test them. Browser audio starts
after interacting with the page; background alerts use device notification sounds.

To receive alerts with the dashboard closed, open **Settings > Notifications** and
choose **Enable push notifications**.
Permission is requested only after clicking. Choose generic alerts, session names,
or short question previews; previews can appear on lock screens. Use **Send test
alert** to verify delivery on your device. iPhone/iPad require opening the installed
Home Screen app. Delivery depends on browser/OS settings and network reachability.

Alerts cover structured questions and Pi terminal input prompts, across sessions,
including with the dashboard closed. Duplicate question IDs are suppressed. Alerts
expire after five minutes; open Starchoir to verify the current state before acting.
Disabling alerts or logging out revokes this browser's server subscription. The
service worker does not cache pages, authentication responses, or conversations.

VAPID keys are generated once in private `push-vapid.json` beside the database.
Subscriptions and deduplication hashes live in SQLite; previews are not persisted.
Keep the key file when backing up the database. Only recognized HTTPS browser push
services are accepted; sends use encrypted Web Push with bounded queues/timeouts.

Notification clicks target the original session even after a question is answered
elsewhere. Existing tabs are matched by decoded session identity, including
machine-filtered URLs. A failed focus attempt does not prevent navigation; a new
window is the fallback. Reconnect links follow only a unique live runtime for the
same machine/conversation, never an unrelated session or fork. Opening the dashboard
checks an existing notification worker for updates without requesting permission.

## Input recovery

Composer drafts are saved on every edit for their machine/conversation, including
prompt, steer and follow-up delivery modes. Switching sessions restores each
conversation's own draft. All queued messages are saved before dispatch, and
coordinator-accepted messages remain visible as Sending and recoverable until Pi
confirms receipt. The pending marker becomes uncertain before network delivery:
reloading never blindly resends an in-flight request. Only matched conversation
queues can reconnect; native command receipts reconcile known outcomes. Known
Pi busy/offline rejections retry with a new command ID after fresh inventory, keeping
their FIFO position across browser reloads. Codex and Antigravity next-turn prompts
wait in this same queue while working or awaiting permission. A native send with
an uncertain outcome keeps its original ID and holds later messages; check the
conversation before dismissing it. Accepted is not task completion.

Antigravity has one **Send** action: it starts an idle turn or queues the message
for the next turn. A bridge without native steering can combine consecutive
queued human messages into one numbered prompt. Each message keeps its own
queue entry, attachment links, and receipt. **Interrupt & redirect** is a separate
busy-turn action: it cancels the selected turn and submits the correction only
if that turn confirms cancellation. Permissions and questions have their own controls.

A compact queue above the composer shows delivery mode and state for local and
submitted messages, without routine delivery banners. Unsent entries are editable;
**Recall** returns one to the composer and preserves any displaced draft as a
recovery copy. Entries already handed to Pi are read-only: its public extension
API does not expose native queue edit or recall. Dismissing an uncertain local
entry never claims to cancel delivery.

Questionnaire selections, custom answers, per-question notes and global notes
are saved on every edit. Submitted answer copies are removed automatically once
their question is no longer pending in a successful inventory response, including
empty declined-answer records. Unsent and unconfirmed answers remain protected;
completed copies do not accumulate against recovery capacity. Restore uses the
exact question and conversation, never automatically submitting an answer. Uncertain answer submissions remain held
until the operator checks Pi and explicitly enables another submission. Inactive
custom text is retained when an option is selected.

In **Settings > Recovery**, **Recovery copies** lets you restore a message into the draft or explicitly forget
it; restoring does not send, and a nonempty replaced draft becomes another copy.
**Saved inputs** in the same dialog exposes saved drafts/answers, explicit deletion and a
private JSON recovery export. **Saved messages** clears message copies and queues
only after confirmation; it cannot cancel work already received by Pi.

Logout and age do not erase unsent input. Pi-confirmed (`invoked`) messages no
longer need browser copies and are removed; coordinator `accepted` alone does not
trigger deletion. Receipt is not task completion. Limits are 1,000 unconfirmed
message copies/1 MiB and 100 draft records/2 MiB, with a nearly-full warning.
Unrelated queue changes from other tabs merge; conflicting edits to the same
message remain blocked. Uncertain/accepted delivery markers never revert to
queued state. Capacity, quota and same-message conflicts have distinct warnings
and stop new sends instead of discarding saved text.
Failed draft writes preserve the latest text in memory for copying/export; keep
that tab open until the warning is resolved. Avoid editing the same draft/queue
in multiple tabs. Browser/site-data deletion or private browsing can still remove
storage: export important input. Browser storage is not an unlimited backup.

Unsent message and answer text remains on this device after logout; explicitly clear it
on shared devices and protect recovery exports. Login/enrollment credential fields are
excluded from input recovery; secrets pasted into message/answer text are not
automatically detected. Settings and conversation caches remain memory-only.
Sidebar ordering retains up to 1,000 conversation identifiers, activity ranks and
states on this device until logout. Creation time ranks new conversations even before
their first message; completed turns, new requests, recorded messages and answers
update their rank. Completion events update immediately, including with queued
work. Newly launched conversations stay pinned while marked New, until first
selection. Other conversations sort by newer activity regardless of connection state. Heartbeats, reconnects and tool updates
do not affect order; connection state and labels break timestamp ties.

## Older conversation messages

Scroll to the top of a connected conversation to load an older page, or use
**Load older messages**. Pages preserve the reader's position and come only from
Pi's current branch with content sharing enabled. Thinking and embedded images
are excluded. Older rows stay in memory for the selected view, bounded to 300
rows and 1 MiB; they are not saved to browser storage. Errors require an explicit
retry. Existing Pi terminals need `/reload` to advertise history paging support.

## Tool-call timeline

Consecutive tool calls share compact, collapsed runs of up to 40 calls. Runs split
at conversation messages, history-page boundaries, gaps over five minutes, or ten
minutes of elapsed time. Running, failed and unfinished calls remain visible in the
run summary. Running calls show a ticking elapsed estimate and any explicit timeout;
a collapsed run shows its oldest active call's timing. Timers stop when the view is
stale or disconnected. Tool details are rendered only when opened.

Expanded calls show shell commands, labeled arguments, before/after edit blocks,
JSON result tables and structured metadata. Diffs distinguish additions and
removals. Large or deeply nested values have bounded previews; **Raw data** exposes
the captured arguments, output and details. All tool content stays inert text.

## Dashboard panes

The sidebar has its own header. Main conversations, threads, and file previews sit in
panes with their own headers. Use **Pane options** to open another session as a tab,
split right, or split below. Drag a tab or a pane's grip to the center of another pane
to group it with its tabs, or to an edge to split. Drag a divider to resize it, or use
its arrow keys. Closing a tab only removes the view from the dashboard.

When panes run out of room, they become tabs and split again when space returns.
Switching tabs keeps the draft or playing preview in the same view. Pane arrangements
are local to the open dashboard tab.

## Compact composer

The message field starts at one line and grows only as needed, up to 120 pixels or
20% of the visible viewport. Keyboard viewport changes resize the workspace and
input together. Attachment, abort and send buttons sit beside the message; compact
model/thinking controls and the icon-sized delivery selector sit underneath.
The delivery picker and tooltip retain full mode names. A compact activity indicator
shows Idle, Busy, Waiting or native Queued messages from current inventory; Offline,
Stale and Unknown distinguish disconnected or unconfirmed states.

Each device has a deterministic coloured identicon in the session list, shared
across its conversations. Disconnected or stale rows are greyed out; the larger
activity dot shows the conversation state independently. Compacting uses a vivid
blue dot with a halo, plus a blue **Compacting** label in the composer.

## Keyboard navigation

The funnel icon beside the session-list count opens the machine filter. Identifiers
in navigation, session facts, message details, delivery receipts and saved-input
summaries copy their full value when clicked, including abbreviated displays.
The sidebar groups old runtimes by machine and conversation, retaining offline
history and distinct connected processes. Connected conversations appear before
ended/offline history, with activity order within each group. New conversations
stay pinned until first selected, even across runtime reloads. Human messages and
completed turns advance activity; peer deliveries, receipts, run starts and native
prompt open/close events do not.

- **Alt+Up / Alt+Down** switches through the visible session list, including offline
  conversations, respecting the machine filter and search. Drafts stay with each conversation.
- **Cmd/Ctrl+K** opens the **Jump** overlay for instant fuzzy matching on session
  titles, directories and machine names across all hosts. The top-navigation Jump
  icon opens it on mobile. Space-separated terms can match across those fields;
  exact matches rank above subsequences. Jump ranks by connection, recent work
  and how recently and often a conversation was opened, independently of sidebar
  ordering. Visit history stays on this device, contains only conversation IDs,
  counters and timestamps, and clears on logout. It is bounded to 500 conversations;
  subsequent visits prune entries unused for 90 days. Jump makes no history request.
  Results show connection/activity state, the current
  session, a copyable identity and its last-activity time (or creation/last-seen fallback). Disconnected runtime
  history is grouped by machine and conversation; distinct connected processes
  remain separate with runtime IDs. Enter chooses the highlighted session; Escape
  closes it.
- **Cmd/Ctrl+Shift+K** focuses the dedicated full-history Search field in the sidebar
  and selects its text. Search remains scoped to the current machine filter.
- **Enter** in search opens the first match; **Up / Down** moves focus into the results.
  In the list, arrow keys and **Home / End** move focus; Enter opens the focused session.
- **Escape** in search clears it and returns focus to the composer.

Shortcuts are listed under **Settings > Keyboard shortcuts**. Session switching
waits during control submission and leaves native select menus and modal dialogs alone.

For slow or metered connections, enable **Settings > Display and data > Reduce data usage**. The open
conversation keeps updating, while unselected conversations are fetched when opened
and linked sessions are checked less often. Browsers that request data saving enable
this by default unless you choose otherwise.

## Markdown in messages

Messages render CommonMark/GFM formatting: links and reference links, autolinks,
headings, nested lists, task checkboxes, emphasis, strikethrough, tables, quotes and
code blocks. Link destinations may contain balanced/escaped parentheses and titles.
Code remains literal. HTML is escaped, unsafe URL schemes are not clickable, and
external images appear as links rather than automatic network requests.

## Math in messages

Conversation messages support inline LaTeX (`$…$` or `\(…\)`) and display math
(`$$…$$` or `\[…\]`, including multiline equations). Presentation MathML
`<math>…</math>` is also supported. Code blocks and inline code remain literal.

KaTeX converts LaTeX to native MathML without external fonts, scripts or inline
styles. Only allowlisted presentation elements and attributes become DOM nodes;
links, HTML integration points, images and scripts are excluded. Formulas are
bounded to 8192 input characters, 256 macro expansions and 512 nodes/32 levels;
at most 64 formulas render per message. Unsupported, incomplete or oversized math
falls back to escaped text. Macro definitions are isolated per formula.
