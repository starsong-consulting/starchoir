# Harnesses

A harness is the agent program a session runs in. Starchoir works with Pi,
Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity, and connects OpenClaw assistants
for messaging. Each harness keeps its own configuration, credentials and
transcripts, and Starchoir connects to the harness without replacing any of them.

## How each harness connects

| Harness | Started from | Connects through |
| --- | --- | --- |
| Pi | A terminal, or the dashboard | The Pi extension in `@starsong/starchoir-agent` |
| Claude Code | The dashboard | A bridge that runs `claude` in print mode with stream-json |
| Codex | The dashboard | A bridge that runs `codex app-server` |
| Gemini CLI | The dashboard | A bridge that runs `gemini --acp` |
| Mistral Vibe | The dashboard | A bridge that runs `vibe-acp` |
| Antigravity | The dashboard | A bridge that runs `agy` over ACP |
| OpenClaw | OpenClaw itself | The `@starsong/starchoir-openclaw` plugin |

Pi sessions you start in a terminal appear in the dashboard once the extension
is installed. Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity sessions appear when
the dashboard starts them: each runs in tmux with a small bridge, the native
host, that ships in both npm packages. A Claude Code or Codex session you start
by hand in a terminal does not appear, but the dashboard can continue its
conversation; see [threads and handoffs](threads.md#switch-harness).

## Where native CLIs are found

Whatever launches sessions on a machine (the coordinator on its own host, the
[launcher](launching.md#the-standalone-launcher), or a connected Pi session)
offers a native harness when it finds its CLI: `claude`, `codex`, `gemini`,
`vibe-acp` or `agy` in an absolute directory on its `PATH`, next to its Node.js, or in
`~/.local/bin`. `STARCHOIR_CLAUDE_BIN`, `STARCHOIR_CODEX_BIN`,
`STARCHOIR_GEMINI_BIN`, `STARCHOIR_VIBE_BIN` and `STARCHOIR_AGY_BIN` set an absolute path instead.
Uninstalling the CLI, or pointing the variable at a missing file, withdraws the
harness. Restart the launcher, coordinator or Pi session after a change.

The dashboard picks a harness by name. It never sends an executable path or a
command line.

## Signing in

Install and sign in to each CLI on the machine as usual, as the user that runs
the sessions. Starchoir does not install CLIs, and keeps provider credentials
out of prompts and launch arguments.

For machines you are not sitting at, **Settings > Providers > Provider login**
starts a sign-in on a chosen machine from the dashboard:

- Pi providers that Pi signs in with OAuth, saved in Pi's own credential store.
- API keys for Pi providers that take one, such as DeepSeek, OpenRouter, Groq or
  Mistral, listed under **API keys for Pi**. Pi saves the key in its own
  credential store on the chosen machine. The dashboard shows only whether a
  key is stored or comes from an environment variable, never the key itself, and
  lets you replace or remove a stored key. A provider Pi is signed in to with
  OAuth keeps that login: a key would replace it, so none is offered. Providers
  whose setup needs more than a key, such as Cloudflare's account IDs, are set
  up with `/login` in Pi.
- Claude Code through `claude auth login`. You open the printed link and paste
  the one-time response back into the dashboard.
- Codex through `codex login --device-auth`, with a verification URL and code.
- Antigravity through `agy acp --login`, with a Google sign-in URL and an
  authorization code.
- Gemini CLI with a Gemini API key or Vertex AI credentials. Google account
  sign-in is no longer offered for individual Gemini Code Assist accounts.
  Starchoir stores the key privately in its agent state directory and hands it to
  each Gemini process.
- Mistral Vibe through the CLI's delegated browser sign-in. Select the launch
  machine and **Native CLI: Mistral Vibe**, open the official link and enter
  the code if shown. Vibe saves the credentials on that machine.

Sign-in attempts expire after ten minutes. Only the provider's own prompts pass
through the dashboard, never a shell.

## Approval modes

The approval picker in a native conversation's toolbar sets how the harness
asks before acting. It uses one set of names and shows each harness only the
modes it supports:

| Mode | Meaning | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- | --- |
| Ask | Ask before actions the harness flags | Default | on-request | Default |
| Ask for every command | Ask before any command outside a trusted set | | untrusted | |
| Accept edits | Allow file edits, ask for the rest | acceptEdits | | Accept edits |
| Auto-review | The harness reviews requests and escalates doubtful ones | Auto | auto-review | Auto |
| Plan only | Plan before executing | Plan | | Plan |
| Deny unless allowed | Never ask, deny anything not allowed | dontAsk | | |
| Ask, allow Starchoir reads | Ask as usual, but always allow Starchoir's checked read tools | | | Default with Starchoir reads allowed |
| YOLO | Run everything without asking | bypassPermissions | never, with full disk access | Starchoir approves every tool request |

Modes the harness reports that are not in this table are listed under their
native names, which is how Gemini CLI's modes appear.

When a harness asks, the dashboard shows the request with **Deny** and **Allow
once**, and **Always allow** where the harness offers a lasting rule. Starchoir
never answers a request on its own unless you chose a mode that does, and a
timeout or disconnect never grants anything. The harness's own rules and hooks
can still allow or deny actions without asking.

New conversations start in these modes:

- Claude Code: Auto when the CLI offers it, otherwise Default. A resumed
  conversation without a saved choice starts in Default.
- Codex: on-request, in a sandbox that allows writes in the working directory and
  no network. YOLO switches it to full access.
- Gemini CLI: YOLO. Starchoir starts it with `--skip-trust`, because Gemini
  refuses every mode other than Default and Plan in a folder it does not trust.
- Mistral Vibe: the approval policy configured in Vibe.
- Antigravity: Auto when offered. New conversations also start with
  Antigravity's own skip-approval flag, which you can turn off in **Session
  details > Skip tool approvals** for the next start.

An explicit choice is saved for that conversation and applies again when it is
resumed. It is not copied to forks, threads or new conversations.

## What each harness supports

| | Pi | Claude Code | Codex | Gemini CLI and Mistral Vibe | Antigravity |
| --- | --- | --- | --- | --- | --- |
| Prompt and follow-up | Yes | Yes | Yes | Yes | Yes |
| Steer a running turn | Yes | Yes | Yes | No | No |
| Interrupt & redirect | No | Yes | Yes | Yes | Yes |
| Abort | Yes | Yes | Yes | Yes | Yes |
| Model choice | Yes | Yes | Yes | Yes | Yes |
| Thinking level | Yes | Effort levels | Yes | When offered | Yes |
| Approval picker | No | Yes | Yes | Yes | Yes |
| Uploads and file previews | Yes | Yes | Yes | Yes | Yes |
| Compaction | Yes | Yes | Yes | No | No |
| Rewind and fork at a message | Yes | Yes | Yes | No | No |
| Reload | Extensions | Bridge | Bridge | Bridge | Bridge |
| Resume | Yes | Yes | Yes | Yes | Yes |

Pi asks questions through the `rpiv-ask-user-question` extension; see
[working with sessions](sessions.md#questions-forms-and-approvals). Sessions
without steering take a follow-up for the next turn instead. **Interrupt &
redirect** cancels the running turn and sends your correction once the cancel is
confirmed. **Reload bridge** replaces a native session's bridge process with the
installed version, keeping the conversation.

## Starchoir tools in native sessions

Native sessions get the Starchoir tools through the harness's own tool
mechanism: an MCP server for Claude Code, Gemini CLI, Mistral Vibe and Antigravity, and
dynamic tools for Codex. They cover messages to other sessions, threads,
workflows, channels, wake-ups, goals, attention flags, forms, secret requests and
shared folders. Pi has a few more, such as reading another session's shared
history. The tools run only during a turn the dashboard knows about, and the
machine's credentials stay in the bridge process.

`STARCHOIR_NATIVE_PEERS=0` in the launcher's environment removes the messaging
and thread tools. Codex registers its tools when a conversation starts, so an
older Codex conversation keeps the tool list it started with.

## Pi

Pi sessions can start in a terminal or from the dashboard. Questions, terminal
confirmations and selections appear in the dashboard and in the terminal, and
the first answer is used. Pi-only features include slash commands,
extension reloads, the conversation tree outline, goal commands and session
moves between machines.

For an idle Pi session using the built-in `openai-codex` endpoint, open the context meter to choose **Auto**, **Standard** or **Maximum**. The selector appears when the local Codex catalog (`$CODEX_HOME/models_cache.json`, normally `~/.codex/models_cache.json`) lists a larger maximum for the exact model and agrees with Pi's standard window. Without a matching range, the meter still offers other available model sizes.

The selection changes Pi's active context window immediately. Pi reserves tokens for automatic compaction and may compact earlier on provider overflow. The advertised maximum is not a guarantee that every request will fit. The agent stores the selection on that machine for this session and model, restores it on resume and leaves other sessions and model defaults alone. Auto removes the override. Increasing the window does not recover previously compacted messages.

## Claude Code

The bridge was checked with Claude Code 2.1.332; older CLIs that lack the
switches it uses are not supported. Check the login as the user that will run sessions:

```sh
claude auth status --json
```

It must report `loggedIn: true`. Each launch gets a private MCP configuration
with only the Starchoir tools, so your user and project MCP servers are not
loaded into these sessions, and your Claude settings files are not edited.
**Resume** passes the conversation's ID to `claude --resume` in its original
directory. Claude Code has to have saved the conversation; a session that never
received a message may have nothing to resume.

Choosing **YOLO** in the approval picker switches to `bypassPermissions`; choose
another mode to leave it. YOLO is offered only when the CLI supports skipping
permissions and the bridge does not run as root. The usage control shows the account's five-hour and weekly
windows as Claude Code reports them.

## Codex

The bridge runs Codex's app server with on-request approvals, in a sandbox that
can write inside the working directory and has no network access. Configure the provider and login in Codex as usual. Steering goes to
the running turn. For models that support it, the context meter lets you choose
a larger context budget for the next resume.

## Mistral Vibe

Install the [official Vibe CLI](https://docs.mistral.ai/vibe/code/cli/install-setup)
on the launch machine. Starchoir starts `vibe-acp`, Mistral's own agent for
[ACP clients](https://docs.mistral.ai/vibe/code/use-vibe-in-other-ides). Use
Provider login or `vibe --setup` to sign in with a Mistral plan. You do not need
to supply an API key. If you prefer a key, configure it directly in Vibe. Direct
API calls from other harnesses use the separate [API allowance](https://docs.mistral.ai/admin/billing-usage/subscriptions).

The picker shows aliases offered by Vibe as `vibe/<alias>`. Model and thinking
changes use Vibe's settings and can change its saved defaults. You can hand off
from another harness, queue messages, stop, and resume the same Vibe session.
Vibe saves a session after its first turn. Resume needs the original machine
and Vibe's saved session history. Handoffs out of Vibe use recent shared
messages only. The full session stays in Vibe.

## Gemini CLI

The bridge runs `gemini --acp --skip-trust` and shares Antigravity's ACP bridge,
so turns, approvals, uploads, previews and resume behave the same. Store a
Gemini API key or Vertex AI credentials with **Provider login** before the first
session. A session whose credentials Gemini rejects stays visible with Gemini's
message and sends no prompts.

## Antigravity

The bridge runs `agy` over ACP in its sandbox, with telemetry off. Sign in on the
host first, or with **Provider login**. Resume reloads the recorded ACP session
and imports its recent messages. Antigravity has no steering or compaction; use a
follow-up or **Interrupt & redirect**.

## OpenClaw

OpenClaw assistants connect through the `@starsong/starchoir-openclaw` plugin as
an enrolled machine. They take part in messages between sessions: a Claw can
list and message opted-in sessions, and Pi sessions can ask or notify the Claw
with the `claw` tool. Setup steps are in the
[plugin's README](../packages/openclaw-extension/README.md).
