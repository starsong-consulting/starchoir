# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability
reporting: open the repository's
[Security tab](https://github.com/starsong-consulting/starchoir/security) and
choose "Report a vulnerability", or go directly to
<https://github.com/starsong-consulting/starchoir/security/advisories/new>.
Do not open a public issue, pull request or discussion for a vulnerability.

Please include the affected package and version (`@starsong/starchoir`,
`@starsong/starchoir-agent` or `@starsong/starchoir-openclaw`), the deployment
setup that matters for the issue (proxy, which agents, relevant `STARCHOIR_*`
settings), steps to reproduce, and the impact you observed. Leave real tokens,
keys and transcripts out of the report.

## Supported versions

Security fixes are made for the latest release of each package. Upgrade to the
latest release before reporting, if you can.

## Scope

[docs/threat-model.md](docs/threat-model.md) describes the trust boundary,
the protections Starchoir relies on and the risks it accepts. Reports are most
useful when they show a way around one of those protections, for example:

- reaching the coordinator API or the agent endpoints without valid
  credentials, or bypassing the `Host` and `Origin` checks;
- enrolling a machine without a valid one-time token, or acting as another
  enrolled machine;
- an enrolled machine or session reaching sessions, files or controls it was
  not granted (cross-machine messaging opt-ins, workspace approvals, folder
  exports, upload folders, private agent state);
- dashboard content (Markdown, math, file previews, shared HTML) executing
  script with access to dashboard credentials or APIs;
- secrets or credentials leaking into logs, storage or transcripts where the
  documentation says they are not kept.

The threat model lists what is out of scope, including a compromised
administrator or coordinator host, actions an agent takes with its own host
permissions after a legitimate prompt, exposure to the public Internet, and
denial of service by a peer that can already reach the proxy.
