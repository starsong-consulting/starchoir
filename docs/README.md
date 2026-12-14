# Starchoir documentation

Starchoir is a self-hosted dashboard for the coding agent sessions on your own
machines. Pi, Claude Code, Codex, Gemini CLI, Mistral Vibe and Antigravity sessions report to
one page, where you answer their questions, steer them, start new ones and hand
work between them, from a desktop browser or a phone.

These pages are for people who install and run Starchoir. They are also
published at [starchoir.com/docs](https://starchoir.com/docs/).

![The Starchoir dashboard with the session list and the Work overview](assets/screens/overview.webp)
The Work overview: sessions waiting for you, follow-ups agents suggested, and scheduled wake-ups, with every session in the sidebar.

## Getting started

- [Getting started](getting-started.md): install the coordinator, sign in, publish it with Tailscale and connect a first agent.
- [News](news.md): recent releases, how to try new features and where to find upgrade instructions.
- [Remote access](remote-access.md): Tailscale Serve in detail, other reverse proxies and listening beyond loopback.
- [Running as a service](service.md): systemd and launchd setups for the coordinator and the launcher.

## Machines and harnesses

- [Enrolling machines](machines.md): machine identities, the Pi extension, content sharing and revocation.
- [Launching sessions](launching.md): starting, resuming and moving sessions from the dashboard, and the standalone launcher.
- [Harnesses](harnesses.md): Pi, Claude Code, Codex, Gemini CLI, Mistral Vibe, Antigravity and OpenClaw, how each is found, signed in and controlled.

## Using the dashboard

- [The dashboard](dashboard.md): the session list, search, labels, workspaces, panes, notifications and keyboard shortcuts.
- [Working with sessions](sessions.md): sending messages, answering questions and approvals, models, usage, and ending sessions.
- [Threads and handoffs](threads.md): threads, forks, switching harnesses, messages between sessions and the Dispatcher.
- [Files and secrets](files.md): uploads, previews, shared folders and secret requests.
- [Agent profiles and workflows](workflows.md): worker models and instructions, saved procedures, goals, attention flags and scheduled checks.
- [Channels](channels.md): webhook events from Alertmanager and other sources for agents to claim and resolve.

## Security

- [Security model](security.md): what Starchoir protects, what it trusts and what it shares.
- [Threat model](threat-model.md): the full trust boundary, protections and residual risks.

## Reference

- [Command line](cli.md): `starchoir`, `starchoir-enroll`, `starchoir-launcher` and the `/starchoir` command in Pi.
- [Environment variables](environment.md): every setting for the coordinator, agents and launchers.
- [Files and directories](state.md): state directories, service templates and what to back up.
- [Preview layouts](preview-layouts.md): composite previews that agents write as `*.starchoir-preview.json`.
- [Protocol](protocol.md): the agent protocol, limits and retention, for integrators.

## Operations

- [Upgrading](upgrading.md): updating packages, and moving from a PiRC install.
- [Backup and recovery](backup.md): backups, restarts, uncertain commands and credential rotation.
