#!/usr/bin/env bash
# Recreate the tl_demo database with fictional demo data (used by the dev server and UI tests).
# Connection comes from the usual PG* environment variables (PGHOST, PGPORT, PGUSER, ...).
set -euo pipefail
cd "$(dirname "$0")/.."
dropdb --if-exists --force tl_demo
createdb tl_demo
psql -X -q -v ON_ERROR_STOP=1 -d tl_demo \
  -f tests/supabase_stub.sql -f supabase/schema.sql -f tests/seed_demo.sql
# migrations run after the demo data, the same order as upgrading a live database
for m in supabase/migrations/*.sql; do psql -X -q -v ON_ERROR_STOP=1 -d tl_demo -f "$m"; done
echo "tl_demo ready"
