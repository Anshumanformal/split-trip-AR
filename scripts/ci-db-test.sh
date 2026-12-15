#!/usr/bin/env bash
# Runs the test suite (unit + DB integration tests) against a throwaway local Supabase.
#
# What it does:
#   1. `supabase init` in a scratch directory (so it never touches the repo's supabase/ folder).
#   2. `supabase start` with only the services the tests need (db, auth, rest, kong).
#   3. Applies supabase/schema.sql twice with psql (ON_ERROR_STOP) to prove it is safe to re-run,
#      then reloads the PostgREST schema cache.
#   4. Runs `npm test` with SUPABASE_TEST_URL / SUPABASE_TEST_KEY pointing at that stack.
#   5. Stops the stack (without a backup) unless CI_DB_KEEP=1.
#
# Requirements: Docker, the Supabase CLI, Node 22 and `npm ci` already run. psql is used when
# available; otherwise it falls back to `docker exec` into the database container.
#
# Usage (from anywhere; paths are resolved relative to the repo):
#   bash scripts/ci-db-test.sh                # or: npm run test:db
#   bash scripts/ci-db-test.sh <scratch-dir>
#
# Environment:
#   CI_DB_SCRATCH      Scratch directory (default: $RUNNER_TEMP/splittrip-ci-db in CI,
#                      ~/.cache/splittrip-ci-db locally). The first argument overrides it.
#   CI_DB_PROJECT      Supabase project id, used in container names (default: splittrip-ci).
#   CI_DB_PORT_OFFSET  Add this to every default 543xx port, e.g. 1000 puts the API on 55321.
#                      Use it locally when another Supabase stack already uses 54320-54329.
#   CI_DB_KEEP=1       Leave the stack running afterwards (stop it later with
#                      `cd <scratch-dir> && supabase stop --no-backup`).
#   CI_DB_SKIP_TESTS=1 Only start the stack and apply the schema, print the test env and keep
#                      the stack running.
#
# Local dry run that won't clash with a stack on the default ports:
#   CI_DB_PORT_OFFSET=1000 CI_DB_PROJECT=splittrip-dry bash scripts/ci-db-test.sh
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
schema="$repo_root/supabase/schema.sql"
scratch="${1:-${CI_DB_SCRATCH:-${RUNNER_TEMP:-$HOME/.cache}/splittrip-ci-db}}"
project="${CI_DB_PROJECT:-splittrip-ci}"
offset="${CI_DB_PORT_OFFSET:-0}"
keep="${CI_DB_KEEP:-0}"
[[ "${CI_DB_SKIP_TESTS:-0}" == "1" ]] && keep=1

log() { printf '\n==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v supabase >/dev/null || die "Supabase CLI not found (https://supabase.com/docs/guides/cli)"
command -v docker >/dev/null || die "Docker not found"
[[ -f "$schema" ]] || die "missing $schema"
[[ "$offset" =~ ^[0-9]+$ ]] || die "CI_DB_PORT_OFFSET must be a non-negative integer"
[[ "$project" =~ ^[A-Za-z0-9_-]+$ ]] || die "CI_DB_PROJECT may only contain letters, digits, _ and -"

mkdir -p "$scratch"
scratch="$(cd "$scratch" && pwd)"
[[ "$scratch" != "$repo_root" ]] || die "scratch dir must not be the repo root"

log "Preparing Supabase project in $scratch"
if ! compgen -G "$scratch/supabase/config.*" >/dev/null; then
  (cd "$scratch" && supabase init)
fi
config="$(compgen -G "$scratch/supabase/config.*" | head -n 1)"
[[ -n "$config" ]] || die "supabase init did not create a config file"
# Handles both config.toml (`project_id = "x"`) and config.jsonc (`"project_id": "x"`).
PROJECT="$project" perl -pi -e 's/^(\s*"?project_id"?\s*[:=]\s*")[^"]*"/$1$ENV{PROJECT}"/' "$config"
if (( offset > 0 )); then
  # Only rewrites the CLI's default 543xx ports, so re-running on the same scratch dir is a no-op.
  OFFSET="$offset" perl -pi -e 's/\b543(\d\d)\b/54300 + $1 + $ENV{OFFSET}/ge' "$config"
fi

stop_stack() {
  if [[ "$keep" != "1" ]]; then
    log "Stopping Supabase"
    (cd "$scratch" && supabase stop --no-backup) || true
  fi
}
trap stop_stack EXIT

log "Starting Supabase (db, auth, rest, kong only)"
(cd "$scratch" && supabase start \
  -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,realtime,mailpit,postgres-meta,supavisor)

status_env="$(cd "$scratch" && supabase status -o env)"
status_value() {
  # Lines look like NAME="value"; prints the value of the first name that is present.
  local name line
  for name in "$@"; do
    line="$(grep -E "^${name}=" <<<"$status_env" | head -n 1 || true)"
    if [[ -n "$line" ]]; then
      line="${line#*=}"; line="${line%\"}"; line="${line#\"}"
      printf '%s' "$line"
      return 0
    fi
  done
}
api_url="$(status_value API_URL)"
api_key="$(status_value PUBLISHABLE_KEY ANON_KEY)"
service_key="$(status_value SECRET_KEY SERVICE_ROLE_KEY)"
db_url="$(status_value DB_URL)"
[[ -n "$api_url" && -n "$api_key" && -n "$db_url" ]] \
  || die "could not read API_URL, PUBLISHABLE_KEY/ANON_KEY and DB_URL from 'supabase status -o env'"

run_sql() {
  if command -v psql >/dev/null; then
    psql "$db_url" -X -q -v ON_ERROR_STOP=1 "$@"
  else
    docker exec -i "supabase_db_${project}" psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"
  fi
}

log "Applying supabase/schema.sql (1st run)"
run_sql < "$schema"
log "Applying supabase/schema.sql again (must be safe to re-run)"
run_sql < "$schema"
run_sql -c "notify pgrst, 'reload schema';"
# Give PostgREST a moment to reload its schema cache before the tests hit it.
sleep 3

if [[ "${CI_DB_SKIP_TESTS:-0}" == "1" ]]; then
  log "Schema applied; stack left running. Test env:"
  echo "SUPABASE_TEST_URL=$api_url"
  echo "SUPABASE_TEST_KEY=$api_key"
  echo "SUPABASE_TEST_SERVICE_KEY=$service_key"
  exit 0
fi

log "Running npm test against $api_url"
cd "$repo_root"
SUPABASE_TEST_URL="$api_url" SUPABASE_TEST_KEY="$api_key" SUPABASE_TEST_SERVICE_KEY="$service_key" npm test
