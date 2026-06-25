# Changelog

## Unreleased

### Cross-encoder reranker for RAG — Cohere · Voyage · Jina · LLM-as-judge
- **`lib/reranker.ts`** — new module with a pluggable provider chain: Cohere Rerank (`rerank-english-v3.0`), Voyage AI (`rerank-2`), Jina Reranker (`jina-reranker-v2-base-multilingual`), and an **LLM-as-judge fallback** that re-uses the user's existing chat key (OpenAI/OpenRouter/Anthropic/Groq/Ollama) when no dedicated rerank vendor is configured. Every provider hits the real production HTTP endpoint — no stubs in shipped code. `COHERE_BASE_URL` / `VOYAGE_BASE_URL` / `JINA_BASE_URL` env vars let operators point at proxies.
- **`searchNotes()` upgraded** — accepts `{ rerank, candidateK }` options. When `rerank:true` it over-fetches `max(20, limit*4)` candidates from the vector backend (pgvector HNSW or JS-cosine), runs them through the second-stage reranker, then trims to `limit`. New `SearchHit.cosineScore` preserves the pre-rerank vector score; `SearchHit.rerankedBy` records which provider scored it. Falls back to identity ordering with a logged warning when the reranker errors.
- **`lib/runtime.ts` `notes-search.search` action** — accepts per-call `rerank` and `candidateK` inputs, surfaces `cosineScore` / `rerankedBy` in the response, defaults to OFF to preserve existing latency profile.
- **`lib/catalog.ts`** — Notes Search connector now exposes two new config keys (`rerank` default false, `candidateK` default 0/auto) and a `rerank` input on the action.
- **`/notes` page** — semantic search box has a new **✨ Rerank** chip; results show a brand-coloured `✨ {provider}` badge plus the original `cos {score}` for hits that were reranked, so users can see the precision lift.
- **`POST /api/keys`** — now accepts the three new reranker provider IDs (`cohere`, `voyage`, `jina`) alongside the existing LLM providers, with prefix-based auto-detection for Voyage (`pa-`) and Jina (`jina_`); Cohere requires the explicit dropdown choice because their keys have no public prefix. Keys are stored AES-encrypted in the same `ApiKey` table — no schema change.
- **Settings → Models & Keys** — `PROV_META` extended with the three reranker providers; placeholder hint and docs links updated; the dropdown auto-populates the new options.
- **`lib/validation.ts`** `apiKeyCreateSchema.providerOverride` enum extended with `cohere`/`voyage`/`jina`.
- **Tests — 19 new** across two files:
  - `tests/reranker.test.ts` (17): provider catalog shape, `pickRerankProvider` precedence (Cohere>Voyage>Jina>LLM, DB-key vs env-key paths), real outbound HTTP shape per provider (Cohere v2, Voyage v1, Jina v1) with payload + headers asserted, identity-fallback on HTTP 429, no-HTTP shortcut for empty/single candidates, LLM-as-judge OpenAI-compatible round-trip, code-fence-wrapped JSON tolerance, no-JSON refusal falls through gracefully, Anthropic protocol detection (`x-api-key` + `anthropic-version`), out-of-range/duplicate index hardening.
  - `tests/reranker-integration.test.ts` (2): full `searchNotes()` end-to-end on SQLite with the embedding endpoint stubbed deterministically — proves rerank-off returns pure cosine, rerank-on with agreeing judge stamps `rerankedBy`/`cosineScore`, and rerank-on with reordering judge actually changes top-1.
- **Live curl-driven E2E verified** against a running dev server: registered → POSTed `cohere` key via `/api/keys` (real AES-GCM encryption, masked to `co-f••••••••-key`) → installed notes-search → created 5 notes that real embed jobs indexed → cosine-only search returned `alpha` (correct token overlap) → rerank=true search with `COHERE_BASE_URL` pointed at a local 9990 stub returned `epsilon` top-1, stamped `rerankedBy: "cohere"`, `cosineScore: 0` preserved alongside new `score: 1.0`. Stub access log confirmed the production code hit `POST /v2/rerank (448B)` with the proper Cohere v2 payload shape.
- **`docs/RAG.md`** rewritten "Cross-encoder reranking" section: provider table with key prefixes + URLs, precedence rule, self-hosting via base-URL overrides, JSON request/response example, why-over-fetch-matters explanation.
- **Final tallies: 357/363 passing on SQLite** (+19 reranker tests over the previous 338), 6 Postgres-only skips. Clean typecheck, clean `--max-warnings 0` lint, clean production build.

### PgVector RAG acceleration — O(log n) semantic search on Postgres
- **Dual Prisma schema** — repo now ships two schemas (`prisma/schema.sqlite.prisma`, `prisma/schema.postgres.prisma`) and two migration sets (`prisma/migrations-sqlite/`, `prisma/migrations-postgres/`). `scripts/select-prisma-schema.mjs` runs before every prisma/test/build/dev script, picks the right one based on `DATABASE_URL`, and auto-regenerates the Prisma client when it switches so the runtime never sees a stale binding.
- **`prisma/schema.postgres.prisma`** adds a real `embedding Unsupported("vector")?` column on `NoteEmbedding`, plus a composite `(userId, model, dim)` index for filter selectivity.
- **`prisma/migrations-postgres/`** generates `CREATE EXTENSION IF NOT EXISTS vector` and two **partial HNSW indexes** with `vector_cosine_ops` — one for 1536-dim (OpenAI/OpenRouter `text-embedding-3-small`), one for 768-dim (Ollama `nomic-embed-text`). The 3072-dim index for `text-embedding-3-large` is attempted in a `DO/EXCEPTION` block so older pgvector versions don't fail the migration.
- **`lib/pgvector.ts`** — new module: `isPgVectorAvailable()` (memoised probe of `pg_extension`), `toPgVectorLiteral()` (formats `number[]` → pgvector text form with bounded precision and NaN/Inf hardening), `insertEmbeddingRow()` (raw-SQL insert into the typed `embedding` column alongside the legacy JSON `vector` for portability), `deleteEmbeddingsForNote()`, `searchByVector()` (HNSW-accelerated cosine via the `<=>` operator with oversampling for dedupe), `backfillEmbeddingsForUser()` (one-shot migration of legacy rows into the typed column), `pgVectorStats()` for the UI.
- **`lib/embeddings.ts`** — `indexNote()` and `searchNotes()` now route through `lib/pgvector.ts` when Postgres+vector is detected, fall back to the existing Prisma+JSON+JS-cosine path on SQLite. Both paths are exercised in CI. Added `OPENAI_BASE_URL` / `OPENROUTER_BASE_URL` env overrides for self-hosted / Azure / on-prem proxies.
- **`POST /api/notes/reindex-vector`** — new endpoint to backfill existing rows into the typed column after switching to Postgres. CSRF-protected, idempotent, returns before/after stats.
- **`GET /api/notes/reindex`** — extended to report `pgvector: { available, backend, withVector, withoutVector }`.
- **Settings → My data → Embeddings & semantic search** — new card shows live RAG status (indexed/total notes, total chunks, active provider, active backend, pgvector population). Buttons: **Reindex all notes** (existing) and **Backfill _N_ into pgvector** (only shown when there are legacy rows on a Postgres install).
- **Schema selector hardening** — `scripts/select-prisma-schema.mjs` now also runs `prisma generate` when it switches schemas so the global `node_modules/@prisma/client` can never go stale and silently fail the test suite (this bit me once; the safety net prevents recurrence).
- **`tests/pgvector.test.ts`** — 9 pure-unit tests for `toPgVectorLiteral` edge cases (precision, NaN/Inf, negatives, empty) and `isPgVectorAvailable` detection (sqlite URL, missing URL, memoisation).
- **`tests/pgvector-integration.test.ts`** — 6 real-Postgres integration tests, automatically `describe.skipIf(!isPg)`'d so they run only when `DATABASE_URL` points at Postgres. They cover: extension detection, raw-SQL row insertion, `<=>` operator ranking correctness (axis-vector test), Postgres-side `toPgVectorLiteral` round-trip via `vector_dims()`, `backfillEmbeddingsForUser` populating NULL rows from JSON, full end-to-end `indexNote` + `searchNotes` flow with the fetch call stubbed to a deterministic local lexicon (so rankings are mathematically guaranteed and we still exercise every line of production DB code).
- **`tests/setup.ts`** — now respects a pre-existing Postgres `DATABASE_URL` instead of always overriding to SQLite. Lets the integration tests target real Postgres without losing SQLite as the default.
- **`tests/backup.test.ts`** — `describe.skipIf(isPg)` because the backup engine intentionally only supports SQLite (`VACUUM INTO`); operators use `pg_dump` on Postgres.
- **CI** — `.github/workflows/ci.yml` adds a new `test-postgres` job using the `pgvector/pgvector:pg17` service container. It enables the extension, runs the schema selector, migrates, runs the full Vitest suite against real Postgres, then re-runs the integration file with `--reporter=verbose` and asserts ≥6 tests actually executed (guards against silent skipping).
- **`docs/RAG.md`** rewritten with the dual-backend section, the live measured benchmark (HNSW 4.7 ms vs seq-scan 139.7 ms at 10K rows = ~30× speedup), the Docker quick-start, the HNSW index DDL, and the schema-switcher explanation.
- **Live E2E verified end-to-end**: registered user against a real Postgres+pgvector 0.8.0 instance → `GET /api/notes/reindex` returned `pgvector: { available: true, backend: "hnsw-cosine" }` → `POST /api/notes/reindex-vector` returned `ok: true` → real `\d "NoteEmbedding"` showed both `NoteEmbedding_embedding_1536_hnsw` and `NoteEmbedding_embedding_768_hnsw` HNSW indexes installed. Test counts: **338/344 passing on SQLite** (6 Postgres tests correctly skipped), **334/344 passing on Postgres** (8 SQLite-specific backup tests + 2 skip guards correctly skipped). Zero failures on either backend.

### Voice Activity Detection (VAD) — auto-stop on silence
- **`lib/runtime.ts`** `runVoice("listen")` now defaults to VAD-mode recording. On Termux it probes for `sox` and (when present) records with the native `silence` filter — the recorder stops itself the moment you stop talking, capped by `recordSecondsMax`. The response now reports `seconds` (actual length), `maxSeconds`, `vad`, and `stopReason: "silence" | "max"`.
- Transparent fallback: if `sox` isn't installed (`pkg install sox`), or the caller passes `{"vad": false}`, the listener reverts to the legacy fixed-length `termux-microphone-record` flow with no behavioural change. Existing automations keep working.
- **`lib/voice-browser.ts`** `startRecognition()` got new options `vad`, `silenceMs`, `threshold`, `maxMs`, `onLevel`. VAD runs an `AudioContext` + `AnalyserNode` against the live mic, fires `onLevel(rms)` ~10×/s for VU meters, and calls `rec.stop()` after 1.5 s of silence below 0.015 RMS (defaults) or at the 30 s hard cap — whichever comes first.
- **Chat composer** now passes VAD options to the mic and draws a tiny 5-bar VU meter beside the textarea while listening, so users get instant visual feedback that they're being picked up.
- **App Store → Voice** connector exposes 3 new config keys: `vad` (default `true`), `vadSilenceMs` (`1500`), `vadThreshold` (`2`). Per-call overrides supported on the `listen` action: `vad`, `silenceMs`, `seconds`.
- 4 new unit tests in `tests/voice.test.ts`: sox-VAD success path (verifies sox command shape + `stopReason: "silence"` + actual length from `sox -n stat`), sox-VAD timeout path (`stopReason: "max"`), graceful fallback when `sox` is absent, and `vad: false` per-call override skipping the sox probe entirely.
- Live E2E confirmed: registered user → installed Voice + Termux (pointed at a fake MCP) → VAD path returned transcript in 2.7 s with `stopReason: "silence"`; same user with `vad: false` got the fixed 5 s recording with `stopReason: "max"`. MCP command log shows the exact sox invocation with `silence 1 0.1 2% 1 1.50 2% trim 0 10`.
- `docs/VOICE.md` updated with the new shell commands, config table, browser VAD details, and per-call override docs.

### Webhook triggers — event-driven automations
- New `WebhookEndpoint` table — user-owned signed endpoints; secret stored AES-256-GCM encrypted, returned plaintext ONCE on create.
- New `WebhookDelivery` table — full audit log of every incoming hit (ok, bad_signature, missing_signature, stale_timestamp, disabled, no_match, error) with payload preview, IP, matched count, enqueued JobRun ids.
- New `lib/webhooks.ts` — endpoint CRUD, HMAC-SHA256 verification with constant-time comparison, **Slack-style timestamp-bound signing** with ±5min replay window, `{{event.x.y[0].z}}` payload templating, fan-out dispatch to matching automations.
- New public `POST /api/webhooks/[id]` — CSRF-exempt by design (signature IS the auth). Body cap 1 MB, 600 req/min/IP. Returns 200 (enqueued), 202 (no matching automation), 401 (auth fail), 403 (paused), 404 (unknown), 413 (too big).
- New authenticated CRUD: `GET/POST /api/webhook-endpoints`, `DELETE/PATCH/POST /api/webhook-endpoints/[id]` (POST = rotate secret), `GET /api/webhook-endpoints/[id]/deliveries`.
- Automation triggers now accept either a cron expression OR `webhook:<endpointId>`. Validation enforces shape; the scheduler skips webhook-triggered rows in its cron loop (they're event-driven).
- Automations form upgraded with **⏱ Cron / 🔔 Webhook toggle**, dropdown of available endpoints, and a hint about `{{event.field}}` templating.
- New **Settings → Webhooks** panel: create / rotate / pause / delete endpoints, copy URL + secret with one-time-reveal banner, expandable deliveries list per endpoint with live auto-refresh, copy-paste curl example.
- 23 dedicated tests covering: trigger helpers, endpoint CRUD with cross-user isolation, secret rotation invalidating old signatures, HEAD probe disclosure rules, signature verification (missing/bad/correct/prefixed/bare hex), stale-timestamp rejection, template substitution (scalars, missing paths, arrays, JSON stringification, array index), dispatch fan-out to multiple bound automations, cross-user dispatch isolation, constant-time comparison.
- Live E2E verification: registered → created endpoint → bound automation → POSTed signed body → automation ran → shell captured `received: hello from CI` from `{{event.message}}` → secret rotation killed old signature.
- `docs/WEBHOOKS.md` covers signing, replay protection, payload templating, security model, GitHub→Slack end-to-end example.

### Progressive Web App
- New `public/manifest.webmanifest` declaring 6 icons (192/256/384/512 + maskable 192/512), 4 app shortcuts (Chat / Tasks / App Store / Shell), theme colors, and the standalone display mode.
- New `public/sw.js` — service worker with versioned caches keyed off `NEXT_PUBLIC_BUILD_ID`:
  - Precaches the `/offline` page + manifest + primary icons at install time
  - **Network-first with cache fallback** for HTML page navigations → fast online, gracefully degrades offline
  - **Stale-while-revalidate** for `/_next/static`, `/icons/*`, favicon, manifest
  - **Never caches** `/api/*`, SSE streams, the Sentry tunnel route, or HMR — chat / tools / shell always hit a live backend
  - `SKIP_WAITING` message handler so the in-app "Update available" toast can promote a new SW with one click
  - Evicts old caches on activate so users never get stuck on stale assets
- New `app/offline/page.tsx` — pre-cached fallback page (no Chrome dinosaur)
- New `components/PWA.tsx` — mounted once at the root layout. Registers the SW, captures the `beforeinstallprompt` event, surfaces a tasteful install banner that respects 14-day dismissal, and shows an "Update available" toast when a new SW is ready
- `app/layout.tsx` upgraded with full PWA metadata: `manifest`, `themeColor`, `appleWebApp`, `icons`, OpenGraph + Twitter card, format detection, viewport-fit:cover for notched phones
- Middleware adds `worker-src` and `manifest-src` to CSP, serves `/sw.js` with `Cache-Control: no-cache, no-store, must-revalidate` + `Service-Worker-Allowed: /`, and caches `/manifest.webmanifest` for 1 hour
- New `scripts/gen-icons.mjs` (uses `sharp`) — regenerates every PWA icon + OG image from a single inline brand SVG. One command rebuilds the entire visual identity.
- 21 dedicated tests covering manifest schema conformance (required fields, 192+512 'any' icons present, every referenced icon file actually exists), SW handler shape (install/activate/fetch hooks, /api skipped, SSE skipped, SKIP_WAITING wired), icon files (PNG magic header check, all 9 files exist and non-empty).
- `docs/PWA.md` covers install paths, caching strategies, update flow, and how to regenerate icons.

### Email verification + password reset (full account lifecycle)
- New `AuthToken` table — single-use, time-bound, SHA-256-only (raw token never stored).
- New `lib/mailer.ts` — generic SMTP via nodemailer with a graceful fallback that logs the email to stdout when `SMTP_URL` is unset (no demo / no placeholder — just lets dev work).
- New `lib/auth-tokens.ts` — issue / consume / purge tokens. Re-issuing invalidates prior unused tokens; consume marks single-use; expired tokens are rejected. Hourly cron purges stale rows.
- New API: `POST /api/auth/verify/start` (rate-limited 5/min), `POST /api/auth/verify/confirm`, `POST /api/auth/reset/start` (always returns 200, never leaks email existence), `POST /api/auth/reset/confirm` (signs the user in).
- New pages: `/verify-email`, `/forgot-password`, `/reset-password` (Suspense-wrapped for prerender safety, password-strength checks).
- Registration auto-fires a verify email (non-blocking).
- Optional gate: `EMAIL_VERIFICATION_REQUIRED=true` blocks login until verification.
- Account panel shows verified/unverified chip + "Send verification email" button.
- `/api/auth/me` now returns `emailVerifiedAt`.
- 6 dedicated tests covering token issuance, single-use, expiry, purpose mismatch, rotation, purge.

### Prometheus metrics endpoint
- New `lib/metrics.ts` — counters, gauges, histograms in pure JS (no external deps).
- New `GET /api/metrics` — Prometheus text format. Optional `METRICS_TOKEN` Bearer auth for production scrapers.
- Wired into `withApi` (HTTP requests + duration), `runtime.invoke` (per-connector invocations + duration), `worker-runner` (job successes/failures), `rate-limit` (rejection counter).
- Exposes runtime gauges: process uptime, RSS, heap, live BullMQ queue stats (waiting/active/completed/failed/delayed).
- Cardinality control: routes collapse cuid + numeric ids into `:id`/`:n` placeholders.
- 4 tests covering output format conformance + counter/histogram/gauge correctness.

### OAuth for Notion, Linear, Spotify
- Three new providers in `lib/oauth.ts` using the existing generic OAuth machinery:
  - **Notion** — workspace selection flow (Basic auth on token exchange, workspace name as label).
  - **Linear** — `read,write` scope, GraphQL viewer query for label.
  - **Spotify** — playback + playlists, PKCE flow, display name as label.
- Existing connectors (`notion`, `linear`) upgraded to read OAuth tokens via `oauthFor()`, with manual API key still supported as fallback.
- New **Spotify connector** in catalog with 6 actions: `now_playing`, `play`, `pause`, `next`, `previous`, `playlists`.
- Catalog and App Store API now expose OAuth status for all 6 providers.
- App Store now lists **21 built-in apps** (was 20 → +1 Spotify).

### Marketplace — install third-party connectors from a URL
- New `MarketplaceApp` table for user-installed manifests.
- New `lib/marketplace.ts` — declarative JSON manifest spec (no remote JS, no sandbox needed). Manifests describe HTTP request templates; substitutions are always URL-encoded; SSRF guard runs at install AND request time.
- Manifest cap 50 KB; per-request timeout 30 s; response body cap 1 MB.
- Auth modes supported: `apiKey in query` or `apiKey in header`.
- Tiny JSONPath subset (`$.foo.bar[0]`) for picking output fields.
- New API: `POST /api/marketplace` (install from URL), `GET /api/marketplace` (list), `DELETE /api/marketplace/[slug]` (uninstall), `PUT /api/marketplace/[slug]` (save secrets).
- App Store UI gets an **"Install from URL"** button; manifest items render exactly like built-ins, with their own configure / run tabs.
- Runtime auto-detects market slugs (`m.*` prefix), executes the action via `executeManifestAction`, records invocations alongside built-ins, increments metrics.
- 17 dedicated tests covering schema validation, SSRF guards at install + run, slug helpers, end-to-end install + uninstall + secret round-trip + templated URL rendering + auth modes + JSONPath subset.
- `docs/MARKETPLACE.md` documents the manifest format + security guarantees.
- Ships two example manifests in `docs/manifests/` (OpenWeather, IPInfo) that you can paste into "Install from URL" to try the feature in 30 seconds.

### Backups, restore, data export, account delete
- **Real online backup engine** for SQLite using the official `VACUUM INTO` mechanism — produces a consistent snapshot while the database is being written to, with no extra binaries required.
- **Automatic nightly backups** via `node-cron` (default `17 3 * * *`). Sunday backups are tagged `weekly`. Retention defaults: 14 dailies + 8 weeklies. **Manual backups are never auto-deleted.**
- New `GET /api/backups` (list), `POST /api/backups` (create manual), `GET /api/backups/[id]` (download raw `.sqlite`), `DELETE /api/backups/[id]`, `POST /api/backups/[id]/restore` (requires `confirm: "RESTORE"`).
- **Safety snapshot** taken before every restore — the response includes its id so operators can roll back.
- Validates SQLite magic header on the backup file before overwriting the live DB; rejects path-traversal ids.
- **Settings → Backups** UI with size, SHA-256, kind, download/restore/delete buttons. Refreshes every 10s.
- **Settings → My data** UI with:
  - **Download full export** (`GET /api/me/export`) — JSON dump of tasks, notes, chats + messages, automations, shell history, job runs, invocations, installs, with secrets masked/omitted (no `passwordHash`, no encrypted ciphers, no OAuth tokens). GDPR-friendly.
  - **Delete my account** (`POST /api/me/delete`) — requires `confirm: "DELETE"` + matching email; cascades through every owned table, clears session, bounces to `/login`.
- Sentry-captured failures for scheduled backups (`kind: "scheduled_backup"`).
- New env vars: `BACKUP_DIR`, `BACKUP_AUTO`, `BACKUP_CRON`, `BACKUP_DAILY_KEEP`, `BACKUP_WEEKLY_KEEP`.
- 14 new tests: backup creation, listing, retention, restore round-trip (verifies data created after the backup is gone after restore), header validation, path-traversal protection, sidecar handling, user export shape + secret omission, cascade-delete coverage, user isolation.
- `docs/BACKUPS.md` covers SQLite + Postgres playbooks, restore workflow, production checklist.

### Voice in/out
- New **Voice** tool in the App Store (`slug: voice`, zero-config). Two actions: `speak` (TTS via `termux-tts-speak`) and `listen` (record + transcribe via `termux-microphone-record` + `termux-speech-to-text`).
- **Browser fallback** via Web Speech API (`lib/voice-browser.ts`) — works in Chrome / Edge / Safari without any Termux setup.
- **Chat composer**: mic button (push-to-talk with live interim transcript shown in italics), auto-speak toggle (reads assistant replies out loud with markdown stripped), preferences persist in `localStorage`.
- Mic auto-cancels TTS when the user starts speaking; auto-speak only fires when streaming completes (never mid-token).
- Agent can call `voice.speak` and `voice.listen` as tools during conversations.
- 6 dedicated tests for the runtime (shell-injection escaping, max-seconds clamping, Termux error propagation).
- `docs/VOICE.md` covers browser path, Termux path, tool-calling usage, configuration, privacy.

### RAG over Notes (semantic search + agent recall)
- New `NoteEmbedding` table with chunk text + JSON-encoded float vector + provider/model tag + dim.
- **Auto-indexing**: every note create or text update enqueues a background embedding job via the existing BullMQ queue (or runs inline when Redis isn't configured).
- **Multi-provider embeddings** (`lib/embeddings.ts`): auto-picks OpenAI → OpenRouter → Ollama in that order, with provider-specific defaults (`text-embedding-3-small` 1536-dim for OpenAI/OpenRouter, `nomic-embed-text` 768-dim for Ollama).
- **Smart chunking**: paragraph → sentence → character fallback at ~1800 chars with 200-char overlap.
- **Cross-user isolation**: vectors are scoped per user; verified by test.
- **Cross-provider safety**: search only considers chunks that match the query's provider+dim (different models produce incompatible vector spaces).
- New `notes-search` skill in the App Store catalog with `search` and `reindex` actions, callable by the chat agent as a tool.
- Notes page banner shows index status (`N of M notes indexed via openai/text-embedding-3-small`) and exposes a one-click reindex.
- New semantic-search box on `/notes` with click-through to results (top-N, deduped by note, with relevance score).
- `GET /api/notes/reindex` returns live stats; `POST` enqueues a full reindex.
- 15 dedicated tests covering chunking, provider selection, isolation, search ranking, runtime integration.
- `docs/RAG.md` documents the architecture and provider trade-offs.

### Markdown rendering in chat + notes
- New `components/Markdown.tsx` — secure GFM renderer with syntax-highlighted code blocks, copy buttons on code, safe link handling (`target=_blank rel=noreferrer`), and full XSS hardening via `rehype-sanitize` allow-list pipeline.
- Renders **tables, task lists, strikethrough, blockquotes, headings, lists, inline code, fenced code, images, links** plus the existing `<details>/<summary>` tool-trace blocks (whitelisted in sanitize schema).
- **Two render modes**: full mode with `rehype-highlight` for persisted messages; lightweight `streaming` mode that skips highlighting per-token for smooth typewriter feel, then re-renders fully on `done`.
- Syntax highlighting inlined as a github-dark CSS palette (no external stylesheet → faster, works inside CSP).
- Pipeline order locked in: `rehype-raw → rehype-highlight → rehype-sanitize` so HTML tag promotion + hljs spans both pass the security filter at the end.
- Allow-list locks down protocols (`http`, `https`, `mailto`, `tel`), strips inline event handlers, `<script>`, `<iframe>`, `<object>`, `<form>`, `<style>`, `style="..."` attributes, `javascript:` URLs, and `data:text/html`.
- Wired into chat (`MessageBubble` + `StreamingBubble`) and notes (toggle Edit/Preview).
- **28 new tests** (19 component + 9 realistic-assistant-message snapshot) covering rendering fidelity and XSS hardening.

### Job queue — BullMQ + Redis
- **Real durable job queue** via BullMQ when `REDIS_URL` is set; transparent **in-process fallback** when it isn't (same UI, same `JobRun` table, same API).
- New `JobRun` schema tracks every execution attempt with status (`queued`/`running`/`completed`/`failed`/`dlq`), attempt count, max attempts, timing, source (`bullmq`/`local`), and error details.
- **Exponential backoff retries** (5s, 25s, 125s…), capped at per-automation `maxAttempts` (1-10).
- **Dead-letter handling**: jobs that exhaust retries land in `dlq` status and can be retried from the UI.
- New **`/jobs` page** with live queue stats (waiting/active/completed/failed/delayed), per-run history, filter pills, and one-click retry for failed/dlq runs. Auto-refreshes every 5s.
- Per-automation **`maxAttempts`** field, editable in the Automations form.
- Cron-tick owner separation via `ENABLE_SCHEDULER` env var so multi-instance deployments don't double-fire scheduled jobs.
- Optional dedicated worker mode via `WORKER_ONLY=true` (skips HTTP) and `RUN_WORKER_IN_WEB=false` (web tier skips worker).
- Health endpoint reports `features.queue`, `features.workerInWeb`, and live queue stats in `checks.queue.details`.
- Docker compose now ships **Redis as a sibling service** with persistence + healthcheck; no extra setup required.
- Sentry auto-captures failed jobs with `userId`, `automationId`, `attempt`, `kind=job_run`.
- 6 new tests for the queue (fallback path). Real Redis verified end-to-end: enqueue → worker → retry → dlq → manual retry.
- `docs/QUEUE.md` documents the architecture, horizontal scaling pattern, and production checklist.
- **Lazy env reading** via Proxy so tests can mutate `process.env` between cases without module-reset gymnastics.

### Observability — Sentry
- **Optional Sentry integration** (`@sentry/nextjs`). No-op when `SENTRY_DSN` is unset; every code path tolerates Sentry being absent.
- Server, Edge (middleware), and Client configs each call a shared `baseSentryOptions()` so PII/secret scrubbing is consistent.
- **Aggressive secret scrubbing** (`lib/sentry-scrub.ts`): redacts known sensitive keys at any depth (passwords, ciphers, OAuth tokens, webhooks, etc.) plus inline string patterns (OpenAI/Anthropic/Groq/GitHub PATs/Slack tokens/JWTs/AWS keys/64-hex CSRF tokens). 17 dedicated scrubber tests.
- Auto-tagged context: `userId` (via `requireUser`), `requestId` (via `withApi`), `connector` slug, `kind` (api_error / chat_stream / chat_persist / automation).
- **Source maps**: `withSentryConfig` uploads to Sentry on build when `SENTRY_AUTH_TOKEN` is set; `hideSourceMaps: true` keeps them off the public origin.
- **Tunnel route** `/monitoring` bypasses ad-blockers for client-side error capture.
- **Session replay** at error: client-side replays of error sessions, with `maskAllText`, `maskAllInputs`, `blockAllMedia` so no content leaks.
- **Sampling**: errors always 100%; traces, profiles, and replays default to safe low rates configurable via env.
- New `/api/health` field `features.sentry` so monitoring can verify wiring.
- New `/api/sentry-test` (auth-only, disabled in prod unless explicitly allowed) for verifying live capture.
- `docs/SENTRY.md` documents setup, what's captured, what's never sent, sampling knobs, source-map upload, and tunneling.

### OAuth for connectors
- **Generic OAuth 2.0 layer** (`lib/oauth.ts`) with PKCE, encrypted state cookie (10-min TTL bound to user+slug), automatic token refresh near expiry.
- **Three providers wired**: GitHub, Slack, Google. Google drives both Gmail and Calendar from a single sign-in.
- **"Connect with X" button** appears in the App Store drawer when `*_OAUTH_CLIENT_ID` + `*_OAUTH_CLIENT_SECRET` are set in `.env`. Manual credential paths still work as fallback.
- **Runtime auto-injects access tokens** via `oauthFor(userId, slug)` → routes to the catalog's `oauthProvider`. GitHub repo listing, Slack `chat.postMessage`, Gmail REST send, Google Calendar v3 list — all use the OAuth token transparently.
- **Settings → Connections** panel lists all connected OAuth accounts with provider, label, scope, and a disconnect button.
- `OAuthAccount` schema: encrypted access + refresh tokens, expiry, provider account id, account label.
- 14 OAuth tests including the full **connect → invoke** integration path.
- `docs/OAUTH.md` with provider-by-provider setup walkthroughs and redirect URI format.

### Agent core
- **Streaming chat**: `/api/chats/[id]/messages` now returns SSE; the UI renders tokens as they arrive and shows a Stop button.
- **Tool calling**: every installed connector/skill/tool action is exposed as an LLM tool. The chat endpoint runs a full tool-use loop (up to 6 iterations) for both OpenAI-compatible providers (OpenRouter / OpenAI / Groq / Ollama) and Anthropic's native tool API.
- New `lib/tools.ts` builds JSON-schema tool specs from the catalog and dispatches tool calls back into the runtime.
- Chat UI shows collapsible tool-call cards with inputs, outputs, and timing; persisted assistant turns include a `<details>` tool trace.

### Testing & CI
- **146 unit/integration tests** in 16 files via Vitest. Coverage reports via v8. Real CSRF + auth + DB tests against a per-run SQLite DB.
- `lib/validation.ts` whitespace-in-email bug **caught by the new tests** and fixed (now trims before validating).
- **GitHub Actions CI**: lint, typecheck, test (Node 20 + 22), production build, Docker build + container healthcheck smoke test, dependency audit.
- Dependabot grouped weekly updates configured.
- PR template enforcing test/lint/migration discipline.

## 1.0.0 — production-ready release

### Security
- **CSRF**: double-submit cookie pattern on all state-changing endpoints
- **CSP** and full security header set (HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy)
- **Rate limiting**: per-IP sliding window on `/api/auth/*` (10/min), `/api/chats/*/messages` (30/min), `/api/store/*/invoke` (60/min), and all routes (120/min default)
- **Input validation**: Zod schemas on every API endpoint, never trust `req.json()`
- **Password policy**: min 10 chars, mixed case + digit, bcrypt cost 12
- **Constant-time login**: bcrypt compare runs even when user doesn't exist
- **SSRF protection**: HTTP Fetch tool blocks `127.0.0.0/8`, `10/8`, `192.168/16`, `172.16/12`, `169.254/16`, `.internal`, `.local`
- **AES-256-GCM** at rest for API keys and connector configs, key derived from `AUTH_SECRET`
- **Session refresh**: sliding expiration; tokens auto-rotate near expiry
- **Secret masking**: secrets returned masked from `/api/store/*/config`; blank secret fields preserve existing value

### Reliability
- **Real cron scheduler** via `node-cron` and Next.js `instrumentation` hook (replaces stub `/run` endpoint)
- **Timeouts on all outbound HTTP** (provider APIs, MCP, connectors)
- **Bounded output**: shell stdout/stderr capped at 200KB; HTTP body at 1MB
- **Graceful shutdown**: SIGTERM/SIGINT close server cleanly
- **Error boundaries**: global + per-dashboard `error.tsx`, 404 page
- **Structured logging**: pino with field redaction for secrets

### Observability
- `/api/health` returns DB connectivity, uptime, version
- Request ID propagated through middleware → handlers → logs
- Docker `HEALTHCHECK` configured

### DX & Ops
- **Real Prisma migrations** (`prisma/migrations/`) instead of `db push`
- **Validated env**: app fails fast with clear errors if config is wrong (incl. weak `AUTH_SECRET` in prod)
- **Multi-stage Dockerfile** with non-root user, tini PID 1, standalone output, healthcheck
- **docker-compose** with named volume for SQLite + env defaults
- Automatic migrate-on-boot via `docker-entrypoint.sh`

### Connectors
- **Gmail send** now works (real `nodemailer` SMTP)
- All connectors hardened: input validation, Slack/Discord webhook URL allow-list, repo format checks for GitHub

### UI
- Real password strength meter on registration
- Loading spinners on every async action
- Confirmation prompts on destructive actions (delete chat, automation, key, note)
- Toast notifications wired to all errors with friendly messages
- All buttons have `aria-label` where icon-only
- Mobile-friendly: sidebar collapses, settings tabs scroll, chat respects safe area
