#!/usr/bin/env bash
# Usage: tests/run.sh  (needs a local Postgres; PGHOST/PGPORT/PGUSER may be set)
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"   # hide "already exists, skipping" notices
cd "$(dirname "$0")/.."
dropdb --if-exists tl_test && createdb tl_test
P="psql -X -q -v ON_ERROR_STOP=1 -d tl_test"
$P -f tests/supabase_stub.sql
$P -f supabase/schema.sql
for m in supabase/migrations/*.sql; do $P -f "$m"; done
$P -f tests/test.sql
