#!/bin/sh
set -e

echo "▲ NationAgent starting…"

# Apply pending migrations (idempotent)
if [ -d "./prisma/migrations" ]; then
  echo "→ Applying database migrations"
  ./node_modules/.bin/prisma migrate deploy --schema=./prisma/schema.prisma || {
    echo "✗ Migration failed"
    exit 1
  }
fi

exec "$@"
