# Marketplace — community connectors

Anyone can publish a connector for NationAgent by hosting a single JSON file at a URL. Users install it with one click from the App Store ("Install from URL").

**No remote code execution.** Manifests are pure data — they describe HTTP requests with templated inputs. The server makes the request on the user's behalf with their secrets injected. This means:

- No `vm2` / sandbox / iframe gymnastics
- No way for a malicious manifest to read your filesystem or shell out
- Same SSRF protections as the built-in HTTP Fetch tool
- All user secrets stay AES-256-GCM encrypted in your database

## Manifest format

```json
{
  "manifestVersion": 1,
  "slug": "openweather",
  "name": "OpenWeather",
  "tagline": "Current weather + forecast",
  "description": "Free 5-day forecast via openweathermap.org",
  "category": "Utility",
  "icon": "☁️",
  "color": "#fbbf24",
  "homepage": "https://openweathermap.org",
  "auth": { "type": "apiKey", "in": "query", "name": "appid" },
  "config": [
    { "key": "apiKey", "label": "API key", "type": "password", "required": true, "secret": true }
  ],
  "actions": [
    {
      "id": "current",
      "label": "Current weather",
      "inputs": [
        { "key": "city", "label": "City", "type": "text", "required": true }
      ],
      "request": {
        "method": "GET",
        "url": "https://api.openweathermap.org/data/2.5/weather?q={{city}}&units=metric"
      },
      "outputJsonPath": "$"
    }
  ]
}
```

### Field reference

| Field | Required | Notes |
|---|---|---|
| `manifestVersion` | yes | Must be `1` |
| `slug` | yes | 3-32 chars `[a-z][a-z0-9-]+[a-z0-9]`. Becomes `m.<slug>` internally |
| `name`, `tagline`, `description` | yes | Plain text only |
| `category`, `icon`, `color` | no | Display metadata |
| `homepage` | no | Linked from the About tab |
| `auth.type` | no | Currently `"apiKey"`. Set `in: "query"` to append `?<name>=<key>` or `in: "header"` to send `<name>: <key>` |
| `config[]` | no | Fields shown in the Configure tab; same shape as built-in connectors |
| `actions[]` | yes | At least 1, at most 20 |
| `actions[].request.method` | yes | GET / POST / PUT / PATCH / DELETE |
| `actions[].request.url` | yes | Templated with `{{var}}`. **Every substitution is `encodeURIComponent`'d** |
| `actions[].request.headers` | no | String values; templated |
| `actions[].request.body` | no | String or object. Object → JSON-stringified |
| `actions[].outputJsonPath` | no | Tiny JSONPath subset: `$`, `$.foo`, `$.foo.bar[0]` |

### Templating

`{{city}}` → URL-encoded user input or secret value, looked up in (in order): action inputs, then connector secrets.

```json
"url": "https://api.example.com/users/{{userId}}?token={{apiKey}}"
```

### Security guarantees (and limits)

- ✅ Target URLs are SSRF-filtered — `localhost`, RFC1918, `169.254.169.254`, `.internal`, `.local` are blocked at install time AND at request time
- ✅ Only `http` / `https`
- ✅ Manifest itself capped at 50 KB
- ✅ Response body capped at 1 MB
- ✅ Per-request 30 s timeout
- ✅ User-supplied input is always URL-encoded in URL substitutions; never injected raw into headers without explicit templating
- ❌ Cannot stream binary file uploads (today)
- ❌ Cannot do OAuth (use a built-in OAuth provider entry instead)
- ❌ Cannot do multi-step request chains (one action = one HTTP request)

## Install from the UI

1. App Store → **Install from URL**
2. Paste the manifest URL
3. The manifest is fetched, validated, persisted
4. The new app shows up like any built-in one — Configure tab for secrets, Run tab to test, agent tool calling works automatically

## Install via the API

```sh
curl -X POST /api/marketplace \
  -H "x-csrf-token: $CSRF" \
  -H "content-type: application/json" \
  -d '{"manifestUrl":"https://example.com/openweather.json"}'
```

## Hosting tips

- Pin a version: `https://example.com/connectors/openweather/v1.json`
- Set `Cache-Control: public, max-age=3600` so reinstalls are cheap
- Ship multiple manifests from one repo with a top-level index for discoverability (not yet consumed by the app — bring your own browse experience)

## Example manifests

See `docs/manifests/` (TBD) for ready-to-install JSON files for OpenWeather, IPInfo, JSONPlaceholder, and a generic Webhook poster.
