# Coordinator link

A link is one process with two separate, administrator-enrolled machine identities, one per coordinator. Administrators explicitly enable peer access for each identity with `followUpOnly: true` through `/api/peer-machines`. Each coordinator independently decides which local machines permit peer messaging. Revoking either link identity or disabling its peer access cuts that side off. The link is not transitive and does not provide file, launch, transcript, or coordinator-administration access.

To show linked sessions in each dashboard, add `"dashboardOrigins":["https://a.example","https://b.example"]` to `link.json`, then have an administrator approve each link machine and its opposite dashboard origin through `POST /api/linked-bridge` with `{"machine":"<link-machine-id>","enabled":true,"origin":"https://other.example"}`. Dashboard rows open the selected conversation on the other coordinator, which uses its own login. The dashboard lists the first page and links to the other coordinator for additional sessions.

The link exposes a peer endpoint named `Coordinator link to <name>` on each coordinator. It is hidden from the dashboard session list. A peer-enabled local Pi session can use its existing `remote_sessions` and `remote_message` tools:

1. Discover the exact local link session with `remote_sessions`.
2. Send a **new follow-up** to that link containing `{"op":"sessions","offset":0}`. The link replies asynchronously with the other coordinator's opted-in session metadata. Use `nextOffset` to page.
3. Send another **new follow-up** to the link containing `{"op":"send","session":"...","runtime":"...","localId":"...","text":"..."}` with the exact values returned. The link replies asynchronously with the destination coordinator's acceptance status and a message ID. Accepted is not completed.
4. To check that delivery, send a new follow-up `{"op":"status","id":"..."}` to the link. A recipient can use `remote_reply`; the link forwards that reply to the exact original sender while both original runtimes remain connected.

Only explicitly authorized nonsecret messages may be relayed. The link sends follow-ups, never steer. It performs no automatic message retry or cross-runtime rerouting. If the link or an original runtime disconnects, a pending reply can be uncertain or unavailable. A link's request IDs and route identities are stored in a private local SQLite database, not message text. Opted-in sessions can enumerate the peer-enabled machines on the other coordinator, so enable peer access only for machines intended to participate.

## Set up

Build with `npm run build`. On each coordinator create a protected one-time enrollment token with `starchoir enroll-token <private-output-file>` (`node apps/coordinator/dist/cli.js enroll-token` from a checkout). Transfer tokens only over a trusted channel, enroll separate link identities using `STARCHOIR_AGENT_DIR=<private-side-directory> node packages/pi-extension/dist/enroll.js <origin> <token-file> <label>`, and delete the consumed token files. Keep each generated `machine.json` private.

On each coordinator, an authenticated administrator must explicitly enable its corresponding link machine with `POST /api/peer-machines`, JSON `{"machine":"<machine-id>","enabled":true,"followUpOnly":true}`. The follow-up-only restriction is enforced by the coordinator, including against a compromised link client. Existing peer-enabled source and destination machines remain independently controlled by their own administrators. Disabling a peer machine without specifying `followUpOnly` does not remove the restriction.

Create a mode-0700 link directory and a mode-0600 `link.json` containing `{"names":["A","B"],"sides":[<contents of A machine.json>,<contents of B machine.json>]}`. Optionally add `"addresses":[null,"100.64.0.1"]` to pin a side to an IP when local DNS cannot resolve its coordinator; TLS still verifies the configured origin hostname. The process runs as the directory owner. Run `STARCHOIR_LINK_DIR=<private-link-directory> node packages/coordinator-link/dist/index.js`; use a service manager to restart it after a crash. Restarting does not replay messages and does not transfer pending replies to a replacement runtime. Its two credentials grant only the peer capabilities configured on their respective coordinators; do not reuse existing Pi agent credentials.
