# Remote access

The coordinator listens on `127.0.0.1` only. Browsers on other devices and
agents on other machines reach it through an HTTPS reverse proxy that runs on
the same host. Tailscale Serve is the recommended proxy.

## What the proxy has to do

- Terminate HTTPS with a certificate that browsers and agents trust. Browsers
  need HTTPS because the session cookie is always `Secure`, and agents refuse
  plain HTTP for any coordinator address other than loopback.
- Forward to `http://127.0.0.1:8787`, or the port set in `STARCHOIR_PORT`.
- Pass the `Host` and `Origin` headers through unchanged, and never add an
  `Origin` header to a request that has none.
- Support WebSocket upgrades on `/agent`.
- Keep request bodies and headers out of its logs. Requests carry prompts, file
  contents, enrollment tokens and session cookies.
- Limit who can connect at the network level to you and your enrolled machines.

The coordinator still checks its own credentials on every request: the admin
token for browsers, and a key per machine for agents. It does not trust
`X-Forwarded-*` or proxy identity headers.

## The origin

`STARCHOIR_ORIGIN` is the exact address browsers and agents use, for example
`https://coordinator.example.ts.net`, without a path, query or credentials. The
coordinator rejects requests whose `Host` header names any other host, which
protects the loopback listener against DNS rebinding. Changes from the browser
also have to carry a matching `Origin`. Without `STARCHOIR_ORIGIN` the origin is
`http://localhost:8787`, which works only on the coordinator host itself.

Port and origin have to agree with what the proxy forwards. If you change the
origin later, browsers sign in again, push notifications need to be enabled
again, and each agent machine still points at the old address, which is saved
in its `machine.json` at enrollment.

## Tailscale Serve

[Tailscale Serve](https://tailscale.com/kb/1312/serve) gives the coordinator a
valid certificate for the host's tailnet name, passes `Host` and `Origin`
through, and is reachable only from devices in your tailnet.

```sh
STARCHOIR_ORIGIN=https://coordinator.example.ts.net starchoir start
tailscale serve --bg --https=443 http://127.0.0.1:8787
tailscale serve status
```

Use Serve. Do not use Funnel, which publishes the service to the Internet, and
do not open router ports.

Tailnet membership alone is not enough. Restrict the coordinator's HTTPS port to
your own identity and your agent machines with tailnet access rules, for example
with a grant like this merged into your existing policy:

```json
{"src": ["group:starchoir-admins"], "dst": ["tag:starchoir"], "ip": ["tcp:443"]}
```

Define `group:starchoir-admins` with your own login, or use your login directly.
This snippet does not remove broader grants that already exist in your policy,
and it needs tag ownership for `tag:starchoir`. Agent machines also need to
reach port 443 on the coordinator host.

## Other reverse proxies

Any HTTPS proxy on the coordinator host can take Tailscale's place if it meets
the requirements above, for example Caddy or nginx behind a VPN or an IP
allowlist. Starchoir assumes one administrator on a private network and makes
no safety claim for exposure to the public Internet.

## Agents on the coordinator host

An agent on the coordinator host normally connects through the public origin
like any other machine. Some setups cannot reach their own HTTPS name, for
example a guest with mirrored networking that cannot loop back through its
host's Tailscale Serve. For those, the coordinator can accept a second address
for agents only:

```sh
STARCHOIR_ORIGIN=https://coordinator.example.ts.net
STARCHOIR_LOCAL_AGENT_ORIGIN=http://127.0.0.1:8787
```

The value must be plain HTTP with the literal address `127.0.0.1` and the same
port as `STARCHOIR_PORT`. `localhost`, IPv6 and other addresses are rejected.
Only enrollment and the agent WebSocket accept it; the dashboard stays on the
public origin. Enroll the local machine against it:

```sh
starchoir-enroll http://127.0.0.1:8787 /path/to/enrollment-token workstation
```

## Listening beyond loopback

When the proxy cannot run on the coordinator host, for example in a container
whose proxy runs elsewhere, the coordinator can listen on another address:

```sh
starchoir serve --host 0.0.0.0 --dangerously-expose-to-network
```

Without the second flag a non-loopback `--host` is refused, and with it every
start prints a warning. Anything that can reach the port can try to sign in,
redeem a leaked enrollment token and open agent connections, and the hop from
the proxy to the coordinator is plain HTTP. Browsers and agents still need the
HTTPS origin. Firewall the port so only the proxy reaches it, and prefer a
private container network.

## Checking the setup

- `ss -ltnp` on Linux or `lsof -nP -iTCP -sTCP:LISTEN` on macOS shows the
  coordinator only on `127.0.0.1:8787`.
- Another device on your LAN cannot connect to the host's LAN address on that
  port.
- Signing in and out works through the proxy, and a device that should not
  reach the coordinator cannot.
