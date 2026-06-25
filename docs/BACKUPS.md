# Backups

NationAgent ships with a real backup engine for SQLite. No demo. No "buy the pro tier." It runs by default.

## How it works

- Uses SQLite's **`VACUUM INTO`** — the official online backup mechanism. Produces a fully consistent snapshot in a single statement while other writes proceed normally.
- Files land in `BACKUP_DIR` (default: `<project>/backups`) named like `nationagent-2026-06-24T03-17-00-daily.sqlite` with a `.json` sidecar containing the size and SHA-256.
- A nightly cron (default `17 3 * * *` = 03:17 every day) is registered automatically when the scheduler starts. Backups created on Sunday are tagged `weekly`.
- Retention: keep last `BACKUP_DAILY_KEEP` daily (default 14) + last `BACKUP_WEEKLY_KEEP` weekly (default 8). **Manual backups are never auto-deleted.**

## UI

**Settings → Backups** lists every backup with size, SHA-256, kind, and three actions:

- 📥 **Download** — raw `.sqlite` file you can store off-host
- 🔄 **Restore** — overwrites the live DB. Type `RESTORE` to confirm. A pre-restore "safety" backup is created first.
- 🗑 **Delete**

## Restore safely

The `POST /api/backups/<id>/restore` endpoint:

1. Validates the file actually starts with the SQLite magic header
2. Takes a **safety snapshot** of the current live DB (a manual backup)
3. Disconnects Prisma cleanly
4. Overwrites the live file
5. Returns the safety backup id so you can roll back

```sh
# From a shell, with CSRF + session cookies:
curl -X POST /api/backups/<id>/restore \
  -H "x-csrf-token: $CSRF" \
  -d '{"confirm":"RESTORE"}'
```

After restore, **restart the server** so any in-flight Prisma connections are dropped.

## CLI / cron

If you'd rather run backups from outside the app process (e.g. cron on the host):

```sh
sqlite3 prisma/dev.db ".backup '/var/backups/nationagent-$(date +%F).sqlite'"
```

The in-app engine and the CLI play nicely together — the in-app retention only manages files matching its own naming pattern.

## Postgres

The in-app engine is SQLite-only. For Postgres:

- Use your provider's automated snapshots (RDS, Cloud SQL, Neon, Supabase…)
- Or schedule `pg_dump` in a sidecar:

```sh
pg_dump "$DATABASE_URL" | gzip > "/backups/$(date +%F).sql.gz"
```

The Settings → Backups panel will detect a non-SQLite database and surface this guidance.

## Per-user data export (GDPR)

Settings → **My data** → "Download full export" returns a JSON file containing every row the user owns:

- tasks, notes, chats + messages, automations, shell history, job runs, invocations, installs
- API keys (label + masked prefix only — never the encrypted bytes)
- OAuth accounts (provider + scope + account label — never the tokens)
- Note embedding summary (count + provider, not the vectors)

`passwordHash` and all encrypted secrets are deliberately omitted. The export is suitable for a GDPR data subject access request.

## Per-user account delete

Settings → **My data** → "Delete my account". Type your email to confirm. Cascades through every related table via Prisma's `onDelete: Cascade`. Session is cleared, user is bounced to `/login`.

## Production checklist

- Mount `BACKUP_DIR` to a **separate volume** from the SQLite database (so a single disk failure doesn't take both)
- Add an off-host sync (rclone / rsync / s3 sync) on a cron — backups in the same datacenter as the DB aren't really backups
- Test restore quarterly — backups you've never restored are wishful thinking
- Set `BACKUP_DAILY_KEEP` + `BACKUP_WEEKLY_KEEP` to match your retention policy
