# Channels

Channels bring events from outside into your sessions: alerts from Alertmanager,
failed CI runs, cron jobs, or anything else that can send JSON. Sessions
subscribe to roles, such as `ops` or `mail-admin`; when an event with that role
arrives, they get a short notification and can claim, investigate and resolve
it.

## Concepts

- A channel is a named stream of events, for example `monitoring` or `ci`. Its
  name is part of the webhook address, and it belongs to a workspace.
- A source is a webhook sender for one channel, with its own token.
- An event has a status (firing, resolved or info), a severity (info, warning or
  critical), a title, a short summary and a payload.
- Roles connect events to sessions. An event names its roles, or the channel's
  rules assign them. Sessions subscribe to roles; there is no subscription to a
  channel itself.

Each channel delivers in one of two ways:

- With **Notify all subscribers**, every subscriber hears about the event, and
  `channel_ack` records who is handling it.
- With **One session claims**, every subscriber sees the event, and one takes it
  with `channel_claim`. The claim is a lease, 30 minutes by default, that the holder
  renews; others are told who holds it. If the lease runs out or the holder
  releases it, everyone hears that the event is open again.

## Create a channel

In **Settings > Channels**, choose **New channel** and set:

- **Name** and **Workspace**.
- **Delivery**: notify all subscribers, or one session claims.
- **Claim lease (minutes)**.
- **Push after (minutes)**: how long a critical event may stay unclaimed and
  unacknowledged before it is pushed to you. 0 turns this off.
- **Triage workflow**: a [saved workflow](workflows.md) that notifications point
  agents to.
- **Default roles**, and **Role rules**, one per line in the form
  `label=value -> role`, for example `job=mailserver -> mail-admin`.

Then **Add source**, pick **Alertmanager** or **Generic webhook**, and **Create
token**. The token is shown once. Events go to:

```text
POST https://coordinator.example.ts.net/api/channels/<channel>/events
Authorization: Bearer <token>
```

On the coordinator host, the command line does the same while the coordinator
runs:

```sh
starchoir channel-save '{"name": "monitoring", "mode": "claim", "defaultRoles": ["ops"]}'
starchoir channel-token monitoring alertmanager alertmanager ~/.local/state/starchoir/alertmanager-token
starchoir channels
```

`channel-token` writes the token to a new file in a private (mode 0700) directory
and prints the webhook path.
See the [command line reference](cli.md#channels) for the fields `channel-save`
accepts.

The sender has to reach the coordinator's HTTPS origin, for example as a device
in your tailnet with an access rule that allows only the coordinator.

## Sources

### Alertmanager

Add a webhook receiver with the token as bearer credentials:

```yaml
receivers:
  - name: starchoir
    webhook_configs:
      - url: https://coordinator.example.ts.net/api/channels/monitoring/events
        http_config:
          authorization:
            credentials_file: /etc/alertmanager/starchoir-token
```

Each alert becomes one event, keyed by its fingerprint, so a repeat updates the
event instead of creating another. The title is `alertname on instance`, the
severity comes from the `severity` label, and a `starchoir_role` label
(comma-separated) sets roles directly instead of the channel's rules.

### Generic webhook

Send JSON with at least a title:

```json
{
  "title": "Nightly build failed",
  "key": "nightly-build",
  "status": "firing",
  "severity": "warning",
  "summary": "Tests failed on main",
  "roles": ["ci"],
  "labels": {"branch": "main"},
  "links": {"Run": "https://ci.example.com/runs/123"}
}
```

`status` is `firing`, `resolved` or `info`. Events with the same `key` update
each other. Up to 100 events can go in one request as `{"events": [...]}`. For
example, from a CI job:

```sh
curl -fsS -X POST https://coordinator.example.ts.net/api/channels/ci/events \
  -H "Authorization: Bearer $(cat ~/.ci-token)" -H 'Content-Type: application/json' \
  -d '{"title": "Nightly build failed", "status": "firing", "roles": ["ci"]}'
```

## Subscribing sessions

Agents subscribe themselves with `channel_subscribe`, giving a role, an optional
minimum severity, and what happens while the session is not running: `hold` keeps
the notification until it runs again, `skip` drops it. Subscriptions survive
reloads and resumes. In **Settings > Channels**, **Assign role** subscribes a
session for you, and each subscriber can be removed there.

A notification contains only titles and metadata, never the payload. Agents read
details with `channel_event`, take an event with `channel_claim`, add notes with
`channel_note`, and finish with `channel_resolve`. A session can raise an event
itself with `channel_publish`. An idle subscriber receives the notification as a
prompt, a busy one as a steer or follow-up.

When every subscriber of an event has ended, the
[Dispatcher](threads.md#the-dispatcher) hears about it and decides whether to
resume one.

## In the dashboard

**Settings > Channels** shows the event feed, open or all, with each event's
state: firing, claimed, acknowledged, escalated or resolved. **Details** shows the
payload and offers **Add note**, **Mark resolved**, **Acknowledge** and
**Release claim**.

![Settings, Channels, with open events from CI and alert sources](assets/screens/channels.webp)
Open events from a CI webhook and an alerts channel.

To get a push when a critical event stays unhandled, check **Also when no session
takes a critical channel event** in **Settings > Notifications**.

## The built-in channel

The `starchoir` channel reports on Starchoir itself, for example a machine whose
sessions stopped sending heartbeats, or a wake-up that failed. The Dispatcher is
subscribed to its role.
