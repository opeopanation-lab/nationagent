# NationAgent

Your personal AI operator — a production-ready full-stack app for tasks, chat with any model, scheduled automations, sandboxed shell execution, an App Store of real connectors, and Termux MCP for running commands on your phone.

[![status](https://img.shields.io/badge/status-production%20ready-22c55e)]() [![license](https://img.shields.io/badge/license-MIT-7c5cff)]()

## 🚀 Deploy to a free host in one click

| Host | Click | What you get |
|---|---|---|
| **Vercel** (recommended for Next.js) | [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fopeopanation-lab%2Fnationagent&env=DATABASE_URL,AUTH_SECRET&envDescription=DATABASE_URL%20is%20a%20Postgres%20URL%20%28Neon%20free%20tier%20works%29.%20AUTH_SECRET%20is%20a%2064-char%20hex%20string.&envLink=https%3A%2F%2Fgithub.com%2Fopeopanation-lab%2Fnationagent%23environment&project-name=nationagent&repository-name=nationagent) | Permanent `*.vercel.app` URL, no sleep, auto-deploy on `git push` |
| **Netlify** | [![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/opeopanation-lab/nationagent) | Permanent `*.netlify.app` URL, no sleep, auto-deploy on `git push` |
| **Render** | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/opeopanation-lab/nationagent) | Permanent `*.onrender.com` URL, sleeps after 15 min idle |
| **Railway** | [![Deploy on Railway](https://railway.app/button.svg)](https://railway.app/new/template?template=https%3A%2F%2Fgithub.com%2Fopeopanation-lab%2Fnationagent) | Permanent `*.up.railway.app` URL, $5 trial credit |

You need a Postgres URL — get one free at **[neon.tech](https://neon.tech)** (no card required), copy the connection string, paste as `DATABASE_URL` when the deploy host asks for env vars.

Generate `AUTH_SECRET` with: `openssl rand -hex 32`

```
┌────────────────────────────────────────────┐
│  Auth · Chat · Tasks · Notes · Shell       │
│  Automations · Termux MCP · App Store      │
│  18 connectors / skills / tools, real APIs │
└────────────────────────────────────────────┘
```

## ✨ Highlights

- **Auth**: local accounts, bcrypt(12), JWT cookies with sliding refresh, password-strength meter, **email verification + password reset** via SMTP, OAuth for GitHub · Slack · Google · Notion · Linear · Spotify
- **Chat**: OpenRouter · OpenAI · Anthropic · Groq · Ollama — paste a key, provider auto-detects, models auto-load. **Streaming + tool calling** with live tool-call cards in the UI. **Markdown rendering** with syntax highlighting, copy buttons, GFM tables. **Voice in/out** with browser STT/TTS + push-to-talk mic and **voice-activity detection** (auto-stops when you stop talking, with a live VU meter); phone-quality via Termux MCP, native sox-based VAD when available.
- **App Store** (21 built-in apps + unlimited third-party via **Install from URL** marketplace): GitHub, Slack, Discord, Notion, Linear, **Spotify**, Gmail, Google Calendar, Weather, Web Search, Filesystem, Summarize, Translate, Researcher, Code Reviewer, **Notes Search (RAG)**, Termux MCP, Local Shell, HTTP Fetch, Scheduler, Voice — every action calls real APIs
- **Marketplace**: install community connectors from a manifest URL. Pure-data JSON spec (no remote JS, no sandbox needed). SSRF-filtered at install + request time.
- **RAG over Notes**: auto-indexed embeddings (OpenAI / OpenRouter / Ollama), semantic search box on `/notes`, agent can recall past notes as a tool. **Postgres + pgvector** acceleration with per-dimension HNSW indexes when `DATABASE_URL` is `postgres://…` (≈30× faster at 10K chunks); transparent fall-back to in-process cosine on SQLite. Optional **cross-encoder rerank** (Cohere · Voyage · Jina, with LLM-as-judge fallback) for higher precision on top results
- **Termux MCP**: auto-opens the Termux app via Android intent (mobile) or `adb start` (desktop)
- **Automations + job queue**: `node-cron` + **BullMQ/Redis** with exponential backoff retries and dead-letter queue. **Webhook triggers** with HMAC-SHA256 signing + replay protection + `{{event.x.y}}` payload templating — bind any automation to GitHub / Stripe / IFTTT / monitoring alerts. Live queue stats and run history at `/jobs`. Transparent in-process fallback when Redis isn't configured.
- **Backups + restore + GDPR export**: automatic nightly SQLite online snapshots, in-app browse/download/restore with safety snapshot, per-user JSON data export, self-service account delete with cascade
- **Progressive Web App**: installs to home screen on Android / iOS / desktop, works offline with smart caching, app shortcuts to Chat/Tasks/Store/Shell, auto-update detection with one-click reload
- **Production hardened**: CSRF, CSP, rate limits, SSRF blocks, validated env, structured logging, **Sentry observability with deep secret scrubbing**, **Prometheus metrics endpoint**, healthchecks, multi-stage Docker, real Prisma migrations

See [`CHANGELOG.md`](./CHANGELOG.md) for the full list.

---

## 🚀 Deploy

### Docker (recommended)

```sh
cd nationagent
cp .env.example .env
# Generate a strong secret
echo "AUTH_SECRET=\"$(openssl rand -hex 32)\"" >> .env

docker compose up -d --build
# Visit http://localhost:3000 → /register
```

The container runs Prisma migrations on boot, drops to a non-root user, exposes a healthcheck, and persists SQLite under a named volume (`nationagent_data`). Logs are structured JSON in production.

### Bare metal

```sh
cp .env.example .env
# Edit AUTH_SECRET, set NODE_ENV=production
npm ci
npm run build
npm run db:migrate
npm start            # binds to $PORT (default 3000)
```

### Behind a reverse proxy (recommended for HTTPS)

Set `TRUST_PROXY=true` in `.env` and forward standard headers:

```nginx
location / {
  proxy_pass http://localhost:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

## 🛠 Development

```sh
cp .env.example .env
npm install
npm run db:migrate:dev    # creates SQLite DB + applies migrations
npm run dev               # http://localhost:3000
```

Useful scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Hot-reload dev server |
| `npm run build` | Production build (standalone output) |
| `npm start` | Run production server |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:migrate:dev` | Create new migration from schema changes |
| `npm run db:studio` | Open Prisma Studio |
| `npm run typecheck` | TypeScript without emit |
| `npm run lint` | ESLint (`--max-warnings 0` in CI) |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Watch mode while iterating |
| `npm run test:ui` | Vitest UI in the browser |
| `npm run test:coverage` | v8 coverage report (`coverage/index.html`) |

## ✅ Tests & CI

- **146 unit/integration tests** across 16 files cover crypto, auth, CSRF, rate limiting, validation, catalog, tools, scheduler, errors, shell sandbox, SSRF, connector runtime, and the streaming + tool-calling loop.
- Run them locally with `npm test`. The suite finishes in ~18 seconds and spins up a fresh SQLite DB in `prisma/test.db` per run.
- `.github/workflows/ci.yml` runs on every PR and push:
  - Lint + typecheck (zero warnings tolerated)
  - Tests on Node 20 **and** 22 with coverage upload
  - Production `next build`
  - **Multi-stage Docker build + container healthcheck** — image is built, run, and `/api/health` must respond before CI is green
  - `npm audit` for high/critical CVEs
- Dependabot grouped weekly updates configured.

## 🔐 Security model

| Concern | Defense |
|---|---|
| Session theft | HttpOnly + SameSite=Lax + Secure (prod), 7-day TTL with sliding refresh |
| CSRF | Double-submit cookie pattern on every mutation |
| XSS | Strict CSP in production, React auto-escapes, no `dangerouslySetInnerHTML` |
| Brute force login | Rate limit (10/min/IP), constant-time bcrypt compare |
| SQL injection | Prisma parameterized queries, no raw SQL on user input |
| SSRF | HTTP Fetch blocks loopback, private nets, link-local, `.internal` |
| Secret exposure | AES-256-GCM at rest, pino redacts secrets in logs, secrets masked in API responses |
| Shell abuse | Allow-list + 15s timeout by default, opt-in unrestricted mode |
| Header attacks | HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy |

## 📱 Termux MCP setup

Settings → **Termux MCP** has a 4-step walkthrough with copy-paste code. TL;DR:

1. Install Termux from [F-Droid](https://f-droid.org/packages/com.termux/) (Play Store one is outdated)
2. In Termux: `pkg install nodejs`, drop in the included bridge script, run with `MCP_TOKEN=… node ~/mcp/server.js`
3. Expose the bridge (Wi-Fi IP, SSH reverse tunnel, or Cloudflare Tunnel)
4. App Store → Termux MCP → install + paste URL/token
5. Click **📱 Launch Termux on device** — opens Termux directly via Android intent

For desktop auto-launch, set `ADB_HOST` and connect via `adb tcpip 5555` over Wi-Fi.

## 🧩 Adding a connector

Edit `lib/catalog.ts` (metadata + config schema + actions), then add an implementation case in `lib/runtime.ts`. The App Store UI, config encryption, secret masking, invocation logging, and rate-limiting all work automatically.

## 📊 Observability

- **Health**: `GET /api/health` → JSON with DB status, uptime, version (used by Docker healthcheck)
- **Logs**: pino structured JSON in production, pretty colored in dev. Secrets auto-redacted.
- **Request IDs**: every response has `x-request-id`; propagated to logs

## 📁 Architecture

```
app/
  (auth)/login, register
  (dashboard)/
    dashboard, tasks, chat/[id], shell,
    automations, notes, store, settings
  api/
    auth/{login,logout,register,me,has-users,csrf}
    tasks, notes, automations, chats, shell, keys, models, invocations
    store/{[slug]/{install,config,invoke}}
    termux/launch, health
lib/
  env.ts         # validated config (fails fast)
  logger.ts      # pino, redacts secrets
  errors.ts      # HttpError + withApi() wrapper
  rate-limit.ts  # sliding window per IP+scope
  validation.ts  # all Zod schemas in one place
  csrf.ts        # double-submit cookie verifier
  auth.ts        # jose JWT sessions + sliding refresh
  crypto.ts      # AES-256-GCM at rest
  db.ts          # Prisma singleton
  client.ts      # browser fetch wrapper (auto CSRF, error normalization)
  providers.ts   # model providers + chat-complete
  catalog.ts     # App Store catalog
  runtime.ts     # connector / skill / tool implementations
  shell.ts       # sandboxed local + Termux MCP
  scheduler.ts   # node-cron runner
  termux-launch.ts
middleware.ts    # security headers + CSP + request IDs
instrumentation.ts # boots scheduler on server start
prisma/
  schema.prisma, migrations/
```

## 📄 License

MIT.
