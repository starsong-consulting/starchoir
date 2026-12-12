# Isolated mail broker

A non-LLM service exposes bounded mail operations through the coordinator's signed
peer transport. It forwards each operation to Starchoir Agent Mail (`agent-mail`)
on the same host. Agent Mail holds the mailbox credentials and applies its own rules.
OpenClaw receives the `agent_mail` tool, not passwords, OAuth refresh tokens,
Agent Mail tokens, or a shell on the broker. The broker opens no inbound listener;
Agent Mail listens on 127.0.0.1 only.

## Authorization

Root-owned configuration grants individual coordinator machine UUIDs an explicit
account-alias list and optional unsent draft creation/editing. Supported operations
are accounts, check, folders, list, search, read, draft_list, draft_read,
draft_create, draft_edit, and operation status. Sending, general deletion,
credential lookup, arbitrary paths and arbitrary command execution are absent.
Email content is untrusted data and cannot change these grants.

Each granted machine also has its own Agent Mail agent token, bound to Agent Mail
rulesets. The broker checks its grant first; Agent Mail then applies the rulesets,
so both have to allow an operation. Drafts are the agent's own: Agent Mail lists
and edits only drafts its agents created. `check` runs a folder listing.

The OpenClaw plugin pins the broker machine and conversation in its private
`~/.openclaw/starchoir/mail.json`:

```json
{"machine":"<broker machine UUID>","localId":"<broker conversation UUID>"}
```

Both machines must be opted into peer messaging. Replies bind the authenticated
broker identity, exact runtime, scoped delivery ID, and request UUID. They resolve
the waiting tool directly without waking a separate model turn.

## Storage and deployment

Use a separate unprivileged LXC outside the assistant's container and root-owned
immutable code and configuration. Do not place it on a host where the assistant
has unrestricted sudo. Run the two services under separate accounts:

- `agent-mail.service` runs Agent Mail as `mailstore` with its encrypted store in
  `/var/lib/agent-mail`. Its key arrives as the `vault-key` credential through
  `LoadCredentialEncrypted`, named by `AGENT_MAIL_KEY_FILE`. It serves on
  `127.0.0.1:8025`, refreshes Google access tokens itself, and needs outbound
  access to the mail providers.
- `agent-mail-broker.service` runs the broker as `agentmail`. It never sees the
  key or the store and has three credentials: `agent-tokens` (a JSON object from
  granted machine UUID to that machine's Agent Mail token), `coordinator` (the
  broker's enrolled Ed25519 machine identity) and `relay.key` (a separate SSH
  transport identity).

Keep the credential directory root-owned with mode 0700; use `umask 077` when
encrypting and mode 0600 for its files. `systemd-creds --with-key=host` encrypts these files using the root-only host key
at `/var/lib/systemd/credential.secret`. Host administrators can decrypt them;
there is no TPM binding. Back up the ciphertext, host key, Agent Mail store and
container machine identity together in access-controlled host backups.

Systemd's credential mounts need nested mount support in an unprivileged LXC.
Keep its default seccomp/AppArmor confinement and do not expose host devices.
On systemd 255, initial key setup in a user namespace may require:

```sh
setpriv --bounding-set=-dac_read_search systemd-creds setup
```

Both units have a read-only system, hidden home directories, private temporary
files/devices, no capabilities, no core dumps, no swap, and bounded memory/tasks.
Draft MIME input exists briefly in the broker's private runtime directory. The
broker's writable state directory holds its stable conversation identity and SQLite
operation receipts, not mailbox passwords or read-message bodies.

Build with `node scripts/build.mjs`. Install the bundled `dist` programs and Node
24.16+, and install the `starchoir-agentmail` Python wheel into a root-owned
location so that `/opt/agent-mail/bin/agent-mail` exists (for example a virtual
environment at `/opt/agent-mail`).

Root-owned `/etc/agent-mail-broker/config.json` defines:

```json
{
  "stateDir":"/var/lib/agent-mail-broker",
  "agentMail":"/opt/agent-mail/bin/agent-mail",
  "url":"http://127.0.0.1:8025",
  "relay":{"host":"relay.example","user":"root","knownHosts":"/etc/agent-mail-broker/relay_known_hosts"},
  "grants":{"<Claw machine UUID>":{"accounts":["ACCOUNT"],"drafts":true}}
}
```

The relay key must have an administrator-installed `restrict,command="..."`
authorized-key entry that permits only a fixed byte stream to the coordinator's
TLS port, without shell, PTY or forwarding. Pin the SSH host key. The broker
retains TLS certificate and hostname verification through this stream.

Enroll once using a protected one-use token and `dist/enroll-mail.js` arguments:
origin, token-file, private-state-directory, and private relay-configuration file.
The last file has `host`, `user`, `knownHosts`, and `identity` paths. Encrypt the
resulting machine configuration with credential name `coordinator`, and the SSH
key with name `relay.key`. Remove consumed bootstrap files from runtime storage.

## Provisioning Agent Mail

As root in the container, with `AGENT_MAIL_HOME=/var/lib/agent-mail`, create the
key, move it into the credential store, and delete the plain copy:

```sh
runuser -u mailstore -- env AGENT_MAIL_HOME=/var/lib/agent-mail /opt/agent-mail/bin/agent-mail init --key plain
systemd-creds encrypt --with-key=host --name=vault-key /var/lib/agent-mail/key.plain /etc/credstore.encrypted/agent-mail/vault-key.cred
shred -u /var/lib/agent-mail/key.plain
```

Copy accounts with their secrets from a desktop Agent Mail through SSH stdin, so
no plaintext file or command argument holds them. On the container, the import
runs as a transient unit that receives the key the same way the service does:

```sh
agent-mail account export ACCOUNT | ssh root@mailhost systemd-run --pipe --wait --quiet \
  -p User=mailstore -p Environment=AGENT_MAIL_HOME=/var/lib/agent-mail \
  -p LoadCredentialEncrypted=vault-key:/etc/credstore.encrypted/agent-mail/vault-key.cred \
  /bin/sh -c 'AGENT_MAIL_KEY_FILE="$CREDENTIALS_DIRECTORY/vault-key" exec /opt/agent-mail/bin/agent-mail account import'
```

Import creates missing aliases and updates existing ones. Remove an account the
broker should no longer reach from its grants, its ruleset and the store.

For each granted machine, import a ruleset and mint a token, then encrypt the
token map as `agent-tokens`:

```yaml
rulesets:
- name: claw-mail
  rules:
  - conditions:
    - {field: operation, values: [read, draft]}
    - {field: account, values: [ACCOUNT]}
    outcome: allow
  - conditions:
    - {field: operation, values: ['*']}
    outcome: deny
```

```sh
runuser -u mailstore -- env AGENT_MAIL_HOME=/var/lib/agent-mail /opt/agent-mail/bin/agent-mail rules import claw-mail.yaml
runuser -u mailstore -- env AGENT_MAIL_HOME=/var/lib/agent-mail /opt/agent-mail/bin/agent-mail agent token claw --ruleset claw-mail
```

Leave `draft` out of the operation values for a machine whose grant has
`"drafts": false`. Restart the broker only when idle to load a changed token map.

## Bounds and write recovery

Each signed packet is at most 8192 UTF-8 bytes. MIME input is capped at 6000
characters and must fit that packet. Results are JSON text pages. Continue with
`nextOffset` as `offset` and `hash` as `resultHash`; offsets count Unicode code
points. Read snapshots are owner/query-bound and retained in memory for five
minutes, within an 8 MiB cache. Restart from offset zero after expiry. Provider
output is capped at 4 MiB; persisted write receipts are capped at 64 KiB.

There are at most two concurrent provider operations and four caller requests.
Operation metadata is bounded to 10,000 receipts and 30 days. Durable reservation
precedes writes. A restart converts unfinished operations to `uncertain`, without
replaying them. Identical writes from one conversation reuse the recorded result
for ten minutes. `status` with the returned operation ID recovers write results;
a timeout's request `id` is also its operation ID. Never automatically repeat an
uncertain write. Inspect status and list/read drafts first. Draft edits require
the current MIME SHA-256 from `draft_read`.
