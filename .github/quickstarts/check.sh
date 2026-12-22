#!/usr/bin/env bash
# Runs one quickstart the way its docs page says, against Nile's test container, and drives
# its main flow: sign up, create a tenant, add a todo with an AI estimate, list the todos.
# AI calls go to mock_ai.py, a local stand-in for an OpenAI-compatible API.
#
# Usage: .github/quickstarts/check.sh <nextjs|node_react|python|drizzle|prisma>
#
# To run it locally, start the test container first. Nile Auth goes on host port 3100,
# because the Node quickstart's backend uses 3000:
#   docker run -d -p 5432:5432 -p 3100:3000 ghcr.io/niledatabase/testingcontainer:latest
# Use a fresh container for each run, as CI does: after many runs, Khnum in the container
# can run out of memory and close connections.
# The check needs Node, Python 3.11+, psql and Google Chrome. It writes the env file the
# docs ask for and deletes it at the end. It stops if that file already exists, so yours
# is safe.
set -euo pipefail

QUICKSTART="${1:?usage: check.sh <nextjs|node_react|python|drizzle|prisma>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="$(cd "$HERE/../.." && pwd)/examples/quickstart/$QUICKSTART"
OUT="${ARTIFACT_DIR:-$(mktemp -d)}"
PYTHON="${PYTHON:-python3}"
PLAYWRIGHT_VERSION=1.66.0

# Test container defaults, from the "Run Locally" docs page
DB_USER=00000000-0000-0000-0000-000000000000
DB_PASSWORD=password
DB_HOSTPORT="127.0.0.1:${NILE_DB_PORT:-5432}"
DB_NAME="test"
DB_ID=01000000-0000-7000-8000-000000000000
DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@$DB_HOSTPORT/$DB_NAME"
AI_PORT="${AI_PORT:-4010}"

[ -d "$DIR" ] || { echo "No quickstart named $QUICKSTART"; exit 1; }
for tool in node npm psql "$PYTHON"; do
  command -v "$tool" >/dev/null || { echo "$tool is required"; exit 1; }
done
mkdir -p "$OUT"
echo "Logs go to $OUT"

# Background processes get their own process groups, so cleanup stops their children too.
set -m
PIDS=()
ENV_FILE=""
cleanup() {
  for pid in ${PIDS[@]+"${PIDS[@]}"}; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  if [ -n "$ENV_FILE" ]; then rm -f "$ENV_FILE"; fi
}
trap cleanup EXIT

fail_with_app_log() {
  echo "$1 Last lines of $OUT/app.log:"
  tail -n 60 "$OUT/app.log"
  exit 1
}

start_app() { # start_app <command...>, run in the quickstart folder
  (cd "$DIR" && exec "$@") >"$OUT/app.log" 2>&1 &
  APP_PID="$!"
  PIDS+=("$APP_PID")
}

wait_for() { # wait_for <url>: any HTTP response counts
  for _ in $(seq 1 120); do
    curl -s -o /dev/null --max-time 5 "$1" && return 0
    kill -0 "$APP_PID" 2>/dev/null || fail_with_app_log "The app stopped before $1 answered."
    sleep 2
  done
  fail_with_app_log "Gave up waiting for $1."
}

write_env() { # write_env <file> <lines...>
  if [ -e "$DIR/$1" ]; then
    echo "$DIR/$1 already exists. Run this check in a checkout without your own env files."
    exit 1
  fi
  ENV_FILE="$DIR/$1"
  printf '%s\n' "${@:2}" >"$ENV_FILE"
}

run_flow() { # run_flow <flow file> <app url>
  local tools
  tools="$(mktemp -d)"
  (cd "$tools" && npm init -y >/dev/null && npm install --no-audit --no-fund "playwright-core@$PLAYWRIGHT_VERSION" >/dev/null)
  cp "$HERE"/flows/*.mjs "$tools/"
  node "$tools/$1" "$2" "$OUT" || fail_with_app_log "The flow failed."
}

# The docs give each quickstart its own todos table. Drop any table left by an earlier run.
create_table() {
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c 'DROP TABLE IF EXISTS todos' -c "$1"
}

NILEDB_ENV=(
  "NILEDB_USER=$DB_USER"
  "NILEDB_PASSWORD=$DB_PASSWORD"
  "NILEDB_API_URL=http://127.0.0.1:${NILE_AUTH_PORT:-3100}/v2/databases/$DB_ID"
  "NILEDB_POSTGRES_URL=postgres://$DB_HOSTPORT/$DB_NAME"
)
AI_ENV=(
  "AI_API_KEY=stand-in-key"
  "AI_BASE_URL=http://127.0.0.1:$AI_PORT/v1"
  "AI_MODEL=accounts/fireworks/models/llama-v3p1-405b-instruct"
  "EMBEDDING_MODEL=nomic-ai/nomic-embed-text-v1.5"
)
# From the Next.js, Node and Python docs pages
TABLE_WITHOUT_KEY='create table todos (
    id uuid DEFAULT (gen_random_uuid()),
    tenant_id uuid,
    title varchar(256),
    estimate varchar(256),
    embedding vector(768),
    complete boolean);'
# From the Drizzle and Prisma docs pages
TABLE_WITH_KEY='CREATE TABLE IF NOT EXISTS "todos" (
    "id" uuid DEFAULT gen_random_uuid(),
    "tenant_id" uuid,
    "title" varchar(256),
    "estimate" varchar(256),
    "embedding" vector(768),
    "complete" boolean,
    CONSTRAINT todos_tenant_id_id PRIMARY KEY("tenant_id","id")
  );'

(cd "$OUT" && exec "$PYTHON" "$HERE/mock_ai.py" "$AI_PORT") >"$OUT/ai.log" 2>&1 &
PIDS+=("$!")

case "$QUICKSTART" in
  nextjs)
    create_table "$TABLE_WITHOUT_KEY"
    write_env .env.local "${NILEDB_ENV[@]}" "${AI_ENV[@]}"
    (cd "$DIR" && npm install && npm run build)
    start_app npm run dev
    wait_for http://localhost:6969
    run_flow nextjs.mjs http://localhost:6969
    ;;
  node_react)
    create_table "$TABLE_WITHOUT_KEY"
    write_env .env "${NILEDB_ENV[@]}" "FE_URL=http://localhost:3006" "${AI_ENV[@]}"
    (cd "$DIR" && npm install && npm run build)
    start_app npm run dev
    wait_for http://localhost:3000
    wait_for http://localhost:3006
    run_flow node_react.mjs http://localhost:3006
    ;;
  python)
    create_table "$TABLE_WITHOUT_KEY"
    write_env .env "DATABASE_URL=$DATABASE_URL" "SECRET_KEY=$(openssl rand -hex 32)" \
      "ALGORITHM=HS256" "ACCESS_TOKEN_EXPIRE_MINUTES=30" "${AI_ENV[@]}"
    (cd "$DIR" && "$PYTHON" -m venv venv && venv/bin/pip install -r requirements.txt)
    (cd "$DIR/ui" && npm install && npm run build)
    start_app venv/bin/uvicorn main:app
    wait_for http://localhost:8000
    run_flow python.mjs http://localhost:8000
    ;;
  drizzle | prisma)
    create_table "$TABLE_WITH_KEY"
    write_env .env "DATABASE_URL=$DATABASE_URL" "${AI_ENV[@]}"
    (cd "$DIR" && npm install)
    # The frontend in fe/ isn't part of the docs walkthrough, so it's only built.
    # Its build loads the Nile SDK, which needs the Nile settings.
    (cd "$DIR/fe" && npm install && env "${NILEDB_ENV[@]}" npm run build)
    start_app npm start
    wait_for http://localhost:3001
    run_flow api.mjs http://localhost:3001
    ;;
  *)
    echo "No check for $QUICKSTART"
    exit 1
    ;;
esac
echo "$QUICKSTART: OK"
