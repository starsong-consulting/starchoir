# Contributing to Starchoir

## Setup

You need Node.js 24 or later and npm.

```sh
git clone https://github.com/starsong-consulting/starchoir.git
cd starchoir
npm ci
npm run build
```

The build depends on `@starsong/agentic-toolkit`, which is not public yet, so
`npm ci` in a public clone cannot fetch it. The published npm packages bundle the
parts they need and install without it.

`npm ci` runs a postinstall step that patches Pi's nested `brace-expansion`
dependency. If you install with `--ignore-scripts`, run `npm run patch:pi`
before running tests or the checkout's Pi executable.

Run the coordinator from the checkout root with
`node apps/coordinator/dist/cli.js serve` (or `npm start`); it serves the
dashboard from `apps/web/dist`. See
[running from a source checkout](docs/deployment.md#running-from-a-source-checkout)
for enrolling a machine against it.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/coordinator` | Coordinator server and `starchoir` CLI, published as `@starsong/starchoir` |
| `apps/web` | Dashboard (React), bundled into the coordinator package |
| `packages/pi-extension` | Pi extension and `starchoir-enroll`, published as `@starsong/starchoir-agent` |
| `packages/harness-host` | Native host for Claude Code, Codex, Gemini CLI and Antigravity, bundled into both packages as `native-host.js` |
| `packages/openclaw-extension` | OpenClaw channel plugin, published as `@starsong/starchoir-openclaw` |
| `packages/protocol` | Shared schemas and helpers, bundled into the other packages |
| `packages/coordinator-link`, `packages/mail-broker` | Optional standalone services |
| `tests` | Node test runner suites (`*.test.ts`) and fixtures |
| `docs` | User and protocol documentation |
| `deploy` | Example service files |

## Checks

```sh
npm run typecheck      # tsc --noEmit over apps, packages and tests
npm run build          # bundles, web build, fonts and compressed assets
npm test               # all test files
npm run check:package  # packs the agent and coordinator packages and smoke-tests them
```

The test suite is memory heavy: many files start coordinators, fake agents or a
jsdom dashboard. `npm test` caps the Node heap at 4 GiB and runs four files at
a time. While iterating, run the test files that cover your change one at a
time with a heap cap:

```sh
NODE_OPTIONS=--max-old-space-size=4096 npx tsx --test tests/launch.test.ts
```

Run the full suite once before you open a pull request. On a machine with
limited memory, lower `--test-concurrency` or run files individually. CI
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs typecheck,
build, tests and the package check.

## Changes

Keep changes focused and describe current behavior in docs and comments. Update
the relevant document under `docs/` or a package README when behavior changes,
and add an entry under "Unreleased" in [CHANGELOG.md](CHANGELOG.md) for
user-visible changes.

Security-relevant behavior is described in
[docs/threat-model.md](docs/threat-model.md). Changes that affect
authentication, file access, network exposure or what agents share should say
so in the pull request. Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), not in public issues.

### Dashboard command controls

Use `apps/web/src/CommandControls.tsx` for command dialogs and forms. `CommandDialog`
provides the named header, scrollable body, native modal behavior and focus return.
Use `DialogCopy` for explanations. In a confirmation, state what will change and the
number and scope of targets. Put Cancel first and the specific action last in
`DialogActions`; give the action the `primary` or `destructive` button variant.
Opening or dismissing the dialog must not run the command. Keep receipt tracking
and retries with the command owner.

Use labeled `CommandInput`, `CommandTextarea`, `CommandSelect` and `CommandCheck`
controls. `CommandButton` defaults to a non-submitting secondary button; set
`type="submit"` only for intentional form submission. Change shared sizing, color
and state treatments in `command-controls.css`. Keep menuitems, compact navigation
and rendered transcript or preview content outside these styles. `CommandMenu`
handles keyboard navigation for footer and session toolbar menus. Usage comes
first, followed by the flexible message filters, harness switch and available
session tools. The tools button shows completed/total tasks and active subagents;
a question mark means the count is unavailable.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`,
`fix:`, `perf:`, `refactor:`, `style:`, `test:`, `docs:`, `build:`, `chore:`,
with an optional scope such as `web`, `coordinator`, `pi-extension`, `claude`
or `native`, for example `fix(web): keep the draft when switching panes`. Mark
breaking changes with `!`. Write the subject in the imperative or as a
description of the new behavior, and explain why in the body when it is not
obvious. A sign-off line is not required.

## License

Starchoir is licensed under the GNU Affero General Public License v3.0 or later.
By submitting a contribution you agree that it is licensed under the same
terms ([LICENSE](LICENSE)).
