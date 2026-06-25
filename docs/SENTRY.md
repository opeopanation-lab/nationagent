# Sentry / observability

NationAgent ships with optional Sentry wiring. When `SENTRY_DSN` is unset, **all Sentry code is a safe no-op** — no network calls, no dependencies pulled into the runtime.

## Quick start

1. Create a project at <https://sentry.io/>
2. Copy the DSN from **Settings → Projects → \<your project\> → SDK Setup**
3. Add to `.env`:

```env
SENTRY_DSN="https://<key>@oXXXX.ingest.sentry.io/<project>"
NEXT_PUBLIC_SENTRY_DSN="https://<key>@oXXXX.ingest.sentry.io/<project>"
SENTRY_ENVIRONMENT="production"
SENTRY_TRACES_SAMPLE_RATE="0.1"
```

4. Restart NationAgent
5. Confirm in `/api/health`:

```json
{ "status": "healthy", "features": { "sentry": true, "scheduler": true } }
```

6. Trigger a test error (logged-in user, non-production by default):

```bash
curl -b cookies.txt http://localhost:3000/api/sentry-test
```

You should see the event land in Sentry within seconds, tagged with `service=nationagent` and `kind=api_error`.

## What gets captured

| Source | Captured | Context attached |
|---|---|---|
| Unhandled API route errors | ✅ | `userId`, `requestId`, `kind=api_error`, request URL/method/headers (scrubbed) |
| Chat stream failures | ✅ | `userId`, `chatId`, `model`, `kind=chat_stream` |
| Chat persistence failures | ✅ | `userId`, `chatId`, `kind=chat_persist` |
| Automation runs that throw | ✅ | `userId`, `automationId`, `action`, `kind=automation` |
| React render errors (client) | ✅ | Component stack, user-id, session replay on error |
| Middleware (Edge) errors | ✅ | Limited context per Edge runtime |
| `HttpError` (401/403/404/etc.) | ❌ (intentional — these are expected) |
| `RateLimitError` (429) | ❌ (intentional) |
| `ZodError` (400) | ❌ (intentional — validation) |

## What is NEVER sent to Sentry

`lib/sentry-scrub.ts` runs on every event/breadcrumb before transmission. It removes:

- **Known sensitive keys** at any nesting depth: `password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `*Cipher`, `webhook`, `secret`, `clientSecret`, `apiKey`, `Authorization`, `Cookie`, `x-csrf-token`, plus anything matching `*_(secret|token|password|cipher|webhook|apikey)`
- **Inline secret patterns** in strings: OpenAI/OpenRouter/Anthropic key prefixes (`sk-…`, `sk-or-…`, `sk-ant-…`), Groq (`gsk_…`), GitHub PATs (`ghp_…`, `github_pat_…`), Slack tokens (`xox[bprsa]-…`), JWTs, AWS access key IDs, 64-hex CSRF tokens
- **PII**: `sendDefaultPii: false` blocks Sentry's automatic PII collection. User id is sent; email/name are not.
- **Session replay text**: `maskAllText`, `maskAllInputs`, `blockAllMedia` mean replays show layout only, never content

## Sampling

| Knob | Default | What it controls |
|---|---|---|
| `SENTRY_TRACES_SAMPLE_RATE` | 0.1 | Fraction of requests with full performance trace |
| `SENTRY_PROFILES_SAMPLE_RATE` | 0 | CPU profiling sample rate |
| `SENTRY_REPLAY_SAMPLE_RATE` | 0 | Fraction of sessions recorded for replay |
| `SENTRY_REPLAY_ON_ERROR_SAMPLE_RATE` | 1 | Fraction of error sessions replayed (always on for errors by default) |

Errors are **always** sampled at 100% — sampling only affects traces/profiles/replays.

## Source maps

`next.config.mjs` wraps with `withSentryConfig` when `SENTRY_DSN` is set. To upload source maps from CI so production stack traces de-minify:

```env
SENTRY_AUTH_TOKEN="sntrys_…"   # https://sentry.io/settings/account/api/auth-tokens/
SENTRY_ORG="your-org"
SENTRY_PROJECT="nationagent"
SENTRY_RELEASE="$GITHUB_SHA"
```

In the GitHub Actions workflow you already have, add to the `build` job:

```yaml
- run: npm run build
  env:
    NODE_ENV: production
    SENTRY_DSN: ${{ secrets.SENTRY_DSN }}
    SENTRY_AUTH_TOKEN: ${{ secrets.SENTRY_AUTH_TOKEN }}
    SENTRY_ORG: ${{ secrets.SENTRY_ORG }}
    SENTRY_PROJECT: ${{ secrets.SENTRY_PROJECT }}
    SENTRY_RELEASE: ${{ github.sha }}
```

`hideSourceMaps: true` is set in next.config so the `.map` files aren't publicly served — only Sentry can de-minify.

## Tunneling (bypass ad-blockers)

The Sentry SDK can be blocked by uBlock and friends. `withSentryConfig({ tunnelRoute: "/monitoring" })` makes the client post events to your own origin instead of `sentry.io`. The route is auto-generated.

## Disabling

Remove or leave `SENTRY_DSN` blank in `.env` and restart. Every export of `lib/observability.ts` becomes a no-op; bundle size stays the same but no network calls are made.

## Test wiring

Authenticated GET `/api/sentry-test` throws a synthetic error. Disabled in production unless `ALLOW_SENTRY_TEST=true` is set — and even then it requires authentication.
