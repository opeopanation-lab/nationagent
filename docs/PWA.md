# Progressive Web App

NationAgent installs as a real app on Android, iOS, macOS, Windows, and ChromeOS. No app store, no review process, no SDK. Open it in any modern browser, hit **Install**, and it lands on the home screen with its own window.

## What you get

- **Install prompt** when the browser detects an installable PWA (Chrome/Edge: a banner card bottom-right; iOS Safari: the share sheet's "Add to Home Screen")
- **Standalone window** — no browser chrome, runs full-screen on phones
- **App shortcuts** — long-press the icon to jump straight to Chat / Tasks / App Store / Shell (Android/Chrome only)
- **Offline page** — pre-cached so a "no signal" navigation shows our offline screen instead of a Chrome dinosaur
- **Smart caching** — page HTML is network-first with cache fallback; static assets are stale-while-revalidate; API responses are never cached
- **Update detection** — when a new version of the app deploys, an "Update available" toast appears with a "Reload" button that triggers the new service worker
- **System theme color** — status bar matches the dark NationAgent palette
- **Open Graph + Twitter cards** for nice link previews

## Install steps

| Platform | How |
|---|---|
| Android (Chrome) | Tap the install banner that appears, or the ⋮ menu → "Install app" |
| iOS Safari | Share sheet → "Add to Home Screen" |
| macOS Safari | File → Add to Dock |
| macOS Chrome / Edge | Address bar install icon (⊕) or the install banner |
| Windows Chrome / Edge | Address bar install icon |
| ChromeOS | Standard Chrome install flow → opens as standalone window |

## What's cached

| Strategy | Used for |
|---|---|
| Precache (install time) | `/offline`, `/manifest.webmanifest`, primary icons |
| Network-first with cache fallback | HTML page navigations (`text/html`) |
| Stale-while-revalidate | `/_next/static/*`, `/icons/*`, favicon, manifest |
| Never cached | `/api/*`, SSE streams (`text/event-stream`), Sentry tunnel (`/monitoring`), HMR (`/_next/webpack-hmr`) |

The "never cached" list is critical — chat streams, automation runs, and shell commands must always hit a live backend. Stale page chrome is acceptable; stale data is not.

## Updating

Cache keys are tagged with the build's `SW_VERSION` (`NEXT_PUBLIC_BUILD_ID` env var → defaults to a Unix timestamp during dev, set this to `$GIT_COMMIT` in CI). When the service worker URL changes, the browser fetches the new SW, installs it in the background, and the page surfaces a one-click "Update available" toast that runs `skipWaiting()` and reloads.

The service worker file itself is served with `Cache-Control: no-cache, no-store, must-revalidate` so the browser always re-checks it on revisit.

## Disabling

PWA features are progressive enhancement. If you want to disable them entirely (e.g. you serve NationAgent from an `<iframe>` and don't want SW interference), don't mount `<PWA />` in `app/layout.tsx`. Everything else keeps working.

## Regenerating icons

The icons in `public/icons/` are generated from a single brand SVG:

```sh
node scripts/gen-icons.mjs
```

Edit `scripts/gen-icons.mjs` if you want to change the brand mark or colors.
