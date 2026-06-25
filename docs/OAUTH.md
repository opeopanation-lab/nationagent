# OAuth setup

NationAgent ships a generic OAuth 2.0 layer with three pre-wired providers:

| Provider | Powers connector(s)      | Notes |
|----------|--------------------------|-------|
| GitHub   | GitHub                   | repo + read:user scope |
| Slack    | Slack                    | chat:write, channels:read, users:read |
| Google   | Gmail, Google Calendar   | one Google account covers both |

When OAuth env vars are set for a provider, a **"Connect with X"** button appears in the App Store drawer for the matching connector(s). Manual credentials still work as a fallback.

## Common redirect URI format

```
{PUBLIC_URL or request origin}/api/oauth/{provider}/callback
```

Examples:
- Local dev: `http://localhost:3000/api/oauth/github/callback`
- Production: `https://nationagent.example.com/api/oauth/google/callback`

Always set `PUBLIC_URL` in production so the redirect URI is stable.

---

## GitHub

1. <https://github.com/settings/developers> → **New OAuth App**
2. Authorization callback URL: `{base}/api/oauth/github/callback`
3. Copy Client ID and generate a Client Secret
4. Add to `.env`:

```env
GITHUB_OAUTH_CLIENT_ID="Iv1.xxxxxxxxxxxx"
GITHUB_OAUTH_CLIENT_SECRET="xxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

5. Restart NationAgent → open App Store → GitHub → **Connect with GitHub**

The token NationAgent stores has `repo read:user` scope. You can list repos, list/create issues. Disconnecting revokes server-side storage (the user must also revoke at github.com/settings/applications to fully un-grant).

---

## Slack

1. <https://api.slack.com/apps> → **Create New App** → from scratch
2. **OAuth & Permissions**
   - Redirect URL: `{base}/api/oauth/slack/callback`
   - User Token Scopes: `chat:write`, `channels:read`, `users:read`
3. **Basic Information** → copy Client ID + Client Secret
4. Add to `.env`:

```env
SLACK_OAUTH_CLIENT_ID="1234567890.1234567890"
SLACK_OAUTH_CLIENT_SECRET="xxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

5. Restart → App Store → Slack → **Connect with Slack** → pick workspace
6. Set "Default channel" in the connector config (e.g. `#general` or a channel ID like `C0123456`)

Slack's `chat.postMessage` requires either an explicit channel input or the configured default.

---

## Google (Gmail + Calendar)

1. <https://console.cloud.google.com/apis/credentials>
2. Create or select a project
3. **Enable APIs**: Gmail API + Google Calendar API
4. **OAuth consent screen** → External → fill out → add scopes:
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   - `.../auth/calendar.readonly`
   - `.../auth/gmail.send`
5. **Credentials** → **Create OAuth client ID** → Web application
   - Authorized redirect URI: `{base}/api/oauth/google/callback`
6. Copy Client ID + Secret to `.env`:

```env
GOOGLE_OAUTH_CLIENT_ID="xxxxxxxx-xxxxxx.apps.googleusercontent.com"
GOOGLE_OAUTH_CLIENT_SECRET="GOCSPX-xxxxxxxxxxxxxxxxxxxx"
```

7. Restart → App Store → Gmail or Google Calendar → **Connect with Google**

Single sign-in serves both Gmail and Calendar connectors. While in "Testing" mode on the consent screen you must add your account as a test user.

---

## How it works internally

- `lib/oauth.ts` — provider registry, PKCE, state cookie (encrypted, 10-min TTL), token exchange, refresh-on-expiry
- `app/api/oauth/[slug]/start` — generates state + PKCE verifier, 302 redirects to the provider's authorize URL
- `app/api/oauth/[slug]/callback` — verifies state, exchanges code for tokens, persists encrypted, redirects back to `/store?oauth=ok&slug=...`
- `OAuthAccount` table — one row per (user, provider). `access_token` and `refresh_token` are AES-256-GCM encrypted with the same key as other secrets.
- `lib/runtime.ts` — `oauthFor(userId, connectorSlug)` resolves via `catalog.oauthProvider` and auto-refreshes near-expiry tokens.

Security:
- State cookie is encrypted + bound to user id + slug + timestamp
- PKCE used where supported (Google)
- Tokens never exposed via API responses
- `disconnect` deletes the row; if the same provider serves multiple connectors, all lose access (this is intentional)
