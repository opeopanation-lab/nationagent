# Inbound webhooks

Bind any automation to an external event instead of (or in addition to) a cron schedule. Useful for:

- **GitHub** events (push, PR opened, issue commented…)
- **Stripe** events (charge succeeded, subscription cancelled…)
- **Linear** events
- **IFTTT** / **Zapier** / **Make** that need to call your agent
- **Monitoring** alerts (Grafana, BetterStack, Sentry → run a shell diagnostic)
- **Manual `curl`s** from your phone or another machine

## How it works

1. Settings → **Webhooks** → create an endpoint. You get a URL + a secret (shown ONCE).
2. Create an Automation. For the trigger, pick **🔔 Webhook** and choose your endpoint. The trigger value becomes `webhook:<endpointId>`.
3. POST to the URL with a valid `X-NationAgent-Signature` header. Every enabled automation bound to that endpoint runs once with the body merged in as `event`.

## Signing requests

Compute `HMAC-SHA256(body, secret)` and send the lowercase hex digest:

```sh
BODY='{"message":"hello"}'
SIG=$(echo -n "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/.*= //')
curl -X POST https://your.host/api/webhooks/<id> \
  -H "Content-Type: application/json" \
  -H "X-NationAgent-Signature: sha256=$SIG" \
  -d "$BODY"
```

### Stronger: bind the timestamp into the signature (Slack-style)

Add an `X-NationAgent-Timestamp` header (Unix seconds). NationAgent then expects HMAC over `{ts}.{body}` and rejects timestamps more than **5 minutes off**:

```sh
TS=$(date +%s)
SIG=$(printf "%s.%s" "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/.*= //')
curl -X POST https://your.host/api/webhooks/<id> \
  -H "X-NationAgent-Timestamp: $TS" \
  -H "X-NationAgent-Signature: sha256=$SIG" \
  -d "$BODY"
```

This prevents replay attacks. Recommended for production.

### Accepted signature formats

- `sha256=abcdef…` (preferred, GitHub convention)
- bare `abcdef…` (also accepted)

Comparison is constant-time via `crypto.timingSafeEqual`.

## Referencing event data in payloads

Inside an automation's `payload`, use `{{event.x.y}}` syntax to substitute incoming JSON fields:

```json
{
  "command": "echo 'PR opened: {{event.pull_request.title}} by {{event.sender.login}}'",
  "target": "local"
}
```

| Template | Example value |
|---|---|
| `{{event.message}}` | string value at `event.message` |
| `{{event.commits[0].author}}` | array index notation |
| `{{event.deep.nested.field}}` | dotted path |
| missing path | empty string (never crashes) |
| non-string value | JSON-stringified |

The raw event is also always available under `payload.event` for actions that prefer to read it directly.

## Responses

| Status | Meaning |
|---|---|
| `200` | Signature OK + at least one automation enqueued. Body: `{ok: true, enqueued: N, jobRunIds: [...]}` |
| `202` | Signature OK but no automation matched (endpoint exists but nothing is bound). Still recorded in the audit log. |
| `401` | Missing/invalid signature OR stale timestamp |
| `403` | Endpoint exists but is paused |
| `404` | Endpoint id doesn't exist |
| `413` | Body > 1 MB |
| `500` | Dispatch crashed (recorded in the audit log) |

## Audit log

Every hit — successful or rejected — appears in Settings → Webhooks → click 👁 on the endpoint. Last 50 deliveries with status, IP, payload, matched automations, and the resulting JobRun ids.

## Rate limits

600 requests per minute per IP across all webhook endpoints. Plenty for typical SaaS event volumes, low enough that a runaway integration doesn't DOS your worker.

## Security model

- **Signature is the only auth.** No session, no CSRF, no Bearer token. The whole point is third parties can hit it without holding your password.
- **Secrets are AES-256-GCM encrypted at rest** with `AUTH_SECRET`-derived key.
- **Rotation is one click.** Old signatures stop working immediately.
- **Replay protection** when timestamps are sent.
- **Length-checked path ids** to block traversal attempts.
- **Body capped at 1 MB.**
- **Per-IP rate limit** prevents a runaway integration from filling the queue.
- **Public HEAD probe** returns 204 / 404 only based on shape (existence is never disclosed without a valid signature).

## End-to-end example: GitHub → Slack via NationAgent

1. **Settings → Webhooks** → create "GitHub demo" → copy URL + secret
2. GitHub repo settings → Webhooks → Add webhook:
   - Payload URL: your endpoint URL
   - Content type: `application/json`
   - Secret: the secret you copied
   - SSL verification: on
   - Events: pick what you want
3. **App Store** → install **Slack** (OAuth or webhook URL)
4. **Automations** → New automation:
   - Trigger: 🔔 Webhook → "GitHub demo"
   - Action: `invoke`
   - Payload: `{"slug":"slack","action":"post_message","input":{"text":"🚨 New {{event.action}} on {{event.repository.full_name}} by {{event.sender.login}}"}}`
5. Push to the repo. Slack notification arrives within seconds.

No third-party glue service. No IFTTT account. No Zapier task limit. Just two services and your NationAgent in the middle.
