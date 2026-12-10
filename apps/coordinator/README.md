# @starsong/starchoir

The Starchoir coordinator: a web dashboard and control plane for coding agent sessions
(Pi, Claude Code, Codex, Gemini CLI, Antigravity and OpenClaw) across your machines.

```sh
npm install -g @starsong/starchoir
starchoir start
```

`starchoir start` shows the generated admin token once and opens the dashboard at
`http://localhost:8787`; `starchoir serve` is the same server for services. It listens
on `127.0.0.1:8787`. Put an HTTPS reverse proxy in front of it, for example
`tailscale serve`, and set `STARCHOIR_ORIGIN` to the exact public origin. The admin
credential stays in `~/.local/state/starchoir/admin-token`.

Agents connect with [`@starsong/starchoir-agent`](https://www.npmjs.com/package/@starsong/starchoir-agent):

```sh
# on the coordinator host; the token file's directory must be mode 0700
starchoir enroll-token ~/.local/state/starchoir/enrollment-token
# on each agent machine, after copying the token into a mode-0700 directory
npx -p @starsong/starchoir-agent starchoir-enroll https://coordinator.example.ts.net /path/to/enrollment-token my-laptop
pi install npm:@starsong/starchoir-agent
```

Documentation, deployment guide and threat model: https://github.com/starsong-consulting/starchoir

License: AGPL-3.0-or-later.
