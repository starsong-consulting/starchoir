# Isolated mail broker

A non-LLM service resolves mailbox credentials privately and exposes bounded mail
operations through the coordinator's signed peer transport. OpenClaw receives the
`agent_mail` tool, not passwords, OAuth refresh tokens, a vault pairing, or a shell
on the broker. The service opens no inbound listener.

## Authorization

Root-owned configuration grants individual coordinator machine UUIDs an explicit
account-alias list and optional unsent draft creation/editing. Supported operations
are accounts, check, folders, list, search, read, draft_list, draft_read,
draft_create, draft_edit, and operation status. Sending, general deletion,
credential lookup, arbitrary paths and arbitrary command execution are absent.
Email content is untrusted data and cannot change these grants.

The OpenClaw plugin pins the broker machine and conversation in its private
`~/.openclaw/starchoir/mail.json`:

```json
{"machine":"<broker machine UUID>","localId":"<broker conversation UUID>"}
```

Both machines must be opted into peer messaging. Replies bind the authenticated
broker identity, exact runtime, scoped delivery ID, and request UUID. They resolve
the waiting tool directly without waking a separate model turn.

## Storage and deployment

Use a separate unprivileged LXC outside the assistant's container, a dedicated
`agentmail` service account, and root-owned immutable code and configuration.
Do not place the store on a host where the assistant has unrestricted sudo.
`agent-mail-broker.service` uses `LoadCredentialEncrypted` for three credentials:

- `mail-secrets`: account profiles and their private passwords/OAuth records.
- `coordinator`: the broker's own enrolled Ed25519 machine identity.
- `relay.key`: a separate SSH transport identity.

Keep the credential directory root-owned with mode 0700; use `umask 077` when
encrypting and mode 0600 for its files. `systemd-creds --with-key=host` encrypts these files using the root-only host key
at `/var/lib/systemd/credential.secret`. Host administrators can decrypt them;
there is no TPM binding. Back up the ciphertext, host key, and container machine
identity together in access-controlled host backups.

Systemd's credential mounts need nested mount support in an unprivileged LXC.
Keep its default seccomp/AppArmor confinement and do not expose host devices.
On systemd 255, initial key setup in a user namespace may require:

```sh
setpriv --bounding-set=-dac_read_search systemd-creds setup
```

The service has a read-only system, hidden home directories, private temporary
files/devices, no capabilities, no core dumps, no swap, and bounded memory/tasks.
Draft MIME input exists briefly in its private runtime directory. The writable
state directory holds its stable conversation identity and SQLite operation
receipts, not mailbox passwords or read-message bodies.

Build with `node scripts/build.mjs`. Install the bundled `dist` programs, the
adapter, a trusted Agent Mail library snapshot (`agent_mail.py`, `drafts.py`,
`jmap_drafts.py`, `google_oauth.py`, `keepass_bridge.py`), Himalaya 2.2.1, Python
with PyNaCl, and Node 24.16+. No desktop vault association is installed there.
`credential_adapter.py` replaces the desktop credential lookup in memory and
redacts known credentials, including freshly refreshed access tokens, from output.

Root-owned `/etc/agent-mail-broker/config.json` defines:

```json
{
  "stateDir":"/var/lib/agent-mail-broker",
  "library":"/opt/agent-mail-broker/library",
  "adapter":"/opt/agent-mail-broker/credential_adapter.py",
  "himalaya":"/opt/agent-mail-broker/bin/himalaya",
  "relay":{"host":"pve.example","user":"root","knownHosts":"/etc/agent-mail-broker/pve_known_hosts"},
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

## Provisioning and refresh

From the existing desktop Vault bridge, run the operator-only exporter:

```sh
python3 provision_credentials.py --library /path/to/agent-mail \
  --accounts ~/.config/agent-mail/accounts.json \
  --identity /private/operator-ssh-key --destination root@pve.example \
  --container CONTAINER_ID --account ACCOUNT
```

Repeat `--account` for each authorized alias. Initial import requires all granted
accounts. Later imports merge selected accounts and preserve the others. Revoked
aliases are removed. The desktop vault and pairing remain unchanged. Credentials
travel through encrypted SSH stdin directly into `systemd-creds`; there is no
plaintext export file, command argument, log, or credential-return endpoint.
Replacement is atomic and retains one encrypted previous version. Restart the
broker only when idle to load changed credentials. Google access tokens refresh
unattended from its encrypted OAuth record; no desktop vault access is needed.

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
