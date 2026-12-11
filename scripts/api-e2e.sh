#!/usr/bin/env bash
# End-to-end test of promptel's AgentSkillsPro account commands against a REAL
# local API (agentskillspro/api-agentskillspro-com), Postgres and MinIO:
#
#   device-code login (blocking, and --no-wait/--resume), whoami, share (and the
#   public read the website's /s/ viewer uses, with its CORS), shares list and
#   delete, publish to the marketplace (listing, bundle upload, server-side
#   verification), login --key-stdin, ASP_API_KEY, logout --revoke, and that asp
#   and serum-style configs see the same login.
#
# The API runs in dev mode with the console mailer, so magic sign-in links are
# printed to its log; the script signs in as a user through one and approves
# the CLI's device code, exactly as a person would in the console.
#
#   API_DIR=../api-claudeskillspro-com bash scripts/api-e2e.sh
#
# Optional: ASP_BIN (an asp CLI to cross-check the shared login), E2E_S3=none
# (skip MinIO; publish then stops at the bundle upload), KEEP=1 (keep the run dir).
# Needs docker, cargo, curl, jq, node. Never point this at production.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
API_DIR=${API_DIR:-$ROOT/../api-claudeskillspro-com}
API_DIR=$(cd "$API_DIR" && pwd)
ASP_BIN=${ASP_BIN:-$ROOT/../claudeskillspro-cli/target/debug/asp}
E2E_S3=${E2E_S3:-minio}
KEEP=${KEEP:-0}
for tool in docker cargo curl jq node; do command -v "$tool" >/dev/null || { echo "missing $tool" >&2; exit 2; }; done

RUN_ID=$(date +%Y%m%d%H%M%S)_$$
RUN=$(mktemp -d /tmp/promptel-api-e2e.XXXXXX)
PG=promptel-e2e-pg-$RUN_ID
MINIO=promptel-e2e-minio-$RUN_ID
API_PID=""
log() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
teardown() {
  local rc=$?
  set +e
  [[ -n $API_PID ]] && kill "$API_PID" 2>/dev/null && wait "$API_PID" 2>/dev/null
  docker rm -f "$PG" "$MINIO" >/dev/null 2>&1
  if [[ $KEEP == 1 ]]; then echo "kept $RUN"; else rm -rf "$RUN"; fi
  exit $rc
}
trap teardown EXIT INT TERM
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
wait_http() { local i; for ((i = 0; i < $2 * 10; i++)); do curl -sf -o /dev/null "$1" && return 0; sleep 0.1; done; echo "timed out waiting for $1" >&2; return 1; }

# --------------------------------------------------------------------- results
PASS=0 FAIL=0
OUT=$RUN/last.out ERR=$RUN/last.err RC=0
record() { # status name note
  if [[ $1 == PASS ]]; then PASS=$((PASS + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$2"
  else FAIL=$((FAIL + 1)); printf '  \033[31mFAIL\033[0m  %s -- %s\n' "$2" "$3"; sed 's/^/        | /' "$OUT" | head -25; sed 's/^/        ! /' "$ERR" | head -10; fi
}
pt() { set +e; node "$ROOT/bin/promptel.js" "$@" >"$OUT" 2>"$ERR"; RC=$?; set -e; { echo "\$ promptel $*"; cat "$OUT" "$ERR"; echo "[rc=$RC]"; } >>"$RUN/transcript.txt"; }
# check <name> <expected rc> <jq filter or ''> -- <promptel args...>
check() {
  local name=$1 want=$2 filter=$3; shift 4
  pt "$@"
  [[ $RC == "$want" ]] || { record FAIL "$name" "exit $RC, wanted $want"; return 0; }
  if [[ -n $filter ]] && ! jq -e "$filter" "$OUT" >/dev/null 2>&1; then record FAIL "$name" "JSON check failed: $filter"; return 0; fi
  record PASS "$name"
}
expect() { # name condition-command...
  local name=$1; shift
  if "$@" >/dev/null 2>&1; then record PASS "$name"; else record FAIL "$name" "check failed: $*"; fi
}

# --------------------------------------------------------------------- stack
log "build the API ($API_DIR)"
(cd "$API_DIR" && cargo build -q --bin api)

log "postgres"
docker run -d --rm --name "$PG" -e POSTGRES_USER=asp -e POSTGRES_PASSWORD=asp -e POSTGRES_DB=asp \
  -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data:rw,size=1g postgres:16 >/dev/null
for i in $(seq 1 100); do docker exec "$PG" pg_isready -U asp -d asp >/dev/null 2>&1 && break; sleep 0.2; done
sleep 1
PG_PORT=$(docker port "$PG" 5432/tcp | head -1 | awk -F: '{print $NF}')
DB_URL="postgres://asp:asp@127.0.0.1:$PG_PORT/asp"

S3_ENV=()
if [[ $E2E_S3 == minio ]]; then
  log "minio"
  docker run -d --rm --name "$MINIO" -p 127.0.0.1::9000 --tmpfs /data:rw,size=512m \
    -e MINIO_ROOT_USER=e2eaccess -e MINIO_ROOT_PASSWORD=e2esecretkey minio/minio:latest server /data >/dev/null
  MINIO_PORT=$(docker port "$MINIO" 9000/tcp | head -1 | awk -F: '{print $NF}')
  wait_http "http://127.0.0.1:$MINIO_PORT/minio/health/ready" 30
  curl -sf -X PUT --aws-sigv4 "aws:amz:us-east-1:s3" -u e2eaccess:e2esecretkey "http://127.0.0.1:$MINIO_PORT/asp-e2e" >/dev/null
  S3_ENV=(HETZNER_S3_ENDPOINT="http://127.0.0.1:$MINIO_PORT" HETZNER_S3_BUCKET=asp-e2e HETZNER_S3_KEY=e2eaccess
    HETZNER_S3_SECRET=e2esecretkey HETZNER_S3_REGION=us-east-1 HETZNER_S3_VHOST=false)
fi

log "api"
API_PORT=$(free_port)
API_URL="http://127.0.0.1:$API_PORT"
API_LOG=$RUN/api.log
mkdir -p "$RUN/api-cwd"
UNSET_ENV=()
while IFS= read -r v; do UNSET_ENV+=(-u "$v"); done < <(compgen -e | grep -E '^(ASP_|HETZNER_)' || true)
(
  cd "$RUN/api-cwd"
  exec env "${UNSET_ENV[@]+"${UNSET_ENV[@]}"}" ASP_ENV=dev RUST_LOG=info ASP_DATABASE_URL="$DB_URL" \
    ASP_API_BIND="127.0.0.1:$API_PORT" ASP_API_PUBLIC_URL="$API_URL" ASP_EMAIL_DRIVER=console \
    ASP_CONSOLE_URL=http://localhost:3000 ASP_DRAIN_SECS=0 "${S3_ENV[@]+"${S3_ENV[@]}"}" "$API_DIR/target/debug/api"
) >"$API_LOG" 2>&1 &
API_PID=$!
wait_http "$API_URL/ready" 120
echo "api $API_URL, postgres :$PG_PORT${MINIO_PORT:+, minio :$MINIO_PORT}"

# The CLI's world: nothing from the caller's shell leaks in.
export HOME=$RUN/home ASP_CONFIG_DIR=$RUN/asp ASP_API_URL=$API_URL NO_COLOR=1
unset ASP_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY XDG_CONFIG_HOME || true
mkdir -p "$HOME"
cp "$ROOT/examples/support_ticket.prompt" "$RUN/ticket.prompt"
cd "$RUN"

session_for() { # email -> a console session token, via the dev mailer's magic link
  local email=$1 link="" i
  curl -sf -X POST "$API_URL/v1/auth/magic/request" -H 'content-type: application/json' -d "{\"email\":\"$email\"}" >/dev/null
  for ((i = 0; i < 100; i++)); do
    link=$(grep -A1 "sign-in link for $email" "$API_LOG" | tail -1 | grep -o 'token=[^ ]*' || true)
    [[ -n $link ]] && break
    sleep 0.1
  done
  curl -sf -X POST "$API_URL/v1/auth/magic/redeem" -H 'content-type: application/json' -d "{\"token\":\"${link#token=}\"}" | jq -r .token
}
approve() { # session user_code
  curl -sf -X POST "$API_URL/v1/auth/device/approve" -H "authorization: Bearer $1" -H 'content-type: application/json' -d "{\"user_code\":\"$2\"}" >/dev/null
}

# --------------------------------------------------------------------- tests
log "sign in"
check "whoami before login: not signed in" 0 '.data.signedIn == false' -- whoami --json
check "share before login: PT701 says to run promptel login" 3 '.errors[0].code == "PT701" and (.errors[0].hint | test("promptel login"))' -- share ticket.prompt --json

SESSION=$(session_for "promptel-e2e@example.test")
node "$ROOT/bin/promptel.js" login >"$RUN/login.out" 2>&1 &
LP=$!
for i in $(seq 1 100); do CODE=$(sed -n 's/^ *Code: *//p' "$RUN/login.out" | tr -d '[:space:]'); [[ -n $CODE ]] && break; sleep 0.1; done
approve "$SESSION" "$CODE"
set +e; wait "$LP"; RC=$?; set -e
cp "$RUN/login.out" "$OUT"; : >"$ERR"
if [[ $RC == 0 ]] && grep -q "Signed in to workspace" "$RUN/login.out"; then record PASS "login (device flow, approved in the console)"; else record FAIL "login (device flow)" "rc $RC"; fi
expect "config is private (0600)" test "$(stat -c %a "$ASP_CONFIG_DIR/config.toml")" = 600
expect "login stored in asp's cloud profile, bound to this server" grep -q "credential_origin = \"$API_URL\"" "$ASP_CONFIG_DIR/config.toml"
KEY=$(sed -n 's/^token = "\(.*\)"/\1/p' "$ASP_CONFIG_DIR/config.toml" | head -1)
expect "the stored credential is a machine key" test "${KEY:0:5}" = "aspk_"
check "whoami after login" 0 '.data.signedIn == true and .data.email == "promptel-e2e@example.test" and .data.principal == "api_key"' -- whoami --json

if [[ -x $ASP_BIN ]]; then
  set +e; "$ASP_BIN" whoami >"$OUT" 2>"$ERR"; RC=$?; set -e
  WS=$(sed -n 's/^workspace_id = "\(.*\)"/\1/p' "$ASP_CONFIG_DIR/config.toml" | head -1)
  if [[ $RC == 0 && -n $WS ]] && grep -q "$WS" "$OUT" "$ERR"; then record PASS "asp sees promptel's login"; else record FAIL "asp sees promptel's login" "rc $RC"; fi
else
  echo "  SKIP  asp cross-check (no asp binary at $ASP_BIN)"
fi

log "share"
check "share a prompt" 0 '.ok and (.data.id | test("^pts_[A-Za-z0-9_-]{43}$")) and (.data.url | test("/s/\\?id=pts_"))' -- share ticket.prompt --json
SHARE_ID=$(jq -r .data.id "$OUT")
curl -s "$API_URL/v1/promptel/shares/$SHARE_ID" >"$OUT"; : >"$ERR"
expect "public read of the share (no credential), as the site's viewer does" jq -e '.bundle.format == "promptel.bundle/1" and .bundle.source.format == "prompt" and (.bundle.skill.content | test("name: ticket-triage")) and .name == "TicketTriage"' "$OUT"
CORS=$(curl -s -o /dev/null -D - -X OPTIONS "$API_URL/v1/promptel/shares/$SHARE_ID" -H 'Origin: https://promptel.agentskillspro.com' -H 'Access-Control-Request-Method: GET' | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)
expect "CORS allows the promptel site to read shares" test "$CORS" = "access-control-allow-origin: https://promptel.agentskillspro.com"
check "shares lists it" 0 "[.data.shares[].id] | index(\"$SHARE_ID\") != null" -- shares --json
check "shares --delete" 0 ".data.deleted == \"$SHARE_ID\"" -- shares --delete "$SHARE_ID" --json
expect "a deleted share is gone (404)" test "$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/v1/promptel/shares/$SHARE_ID")" = 404
check "deleting it again: not found" 3 '.errors[0].code == "PT703"' -- shares --delete "$SHARE_ID" --json
ROWS=$(docker exec "$PG" psql -U asp -d asp -Atc "select count(*) from promptel_shares")
expect "share rows are in Postgres (and deleted ones are gone)" test "$ROWS" = 0
check "share again for the record" 0 '.ok' -- share ticket.prompt --json
expect "one share row stored" test "$(docker exec "$PG" psql -U asp -d asp -Atc "select count(*) from promptel_shares")" = 1

log "publish"
check "publish --dry-run" 0 '.data.listing.slug == "ticket-triage" and .data.lint.score == 100' -- publish ticket.prompt --dry-run --json
if [[ $E2E_S3 == minio ]]; then
  check "publish to the marketplace" 0 '.ok and .data.slug == "ticket-triage" and .data.resumed == false and .data.confirmed.slug == "ticket-triage"' -- publish ticket.prompt --json
  check "publish again resumes the existing listing" 0 '.ok and .data.resumed == true' -- publish ticket.prompt --json
  curl -s "$API_URL/v1/skills/ticket-triage" >"$OUT"
  expect "the published skill is in the catalog" jq -e '.slug == "ticket-triage" or .skill.slug == "ticket-triage"' "$OUT"
  if [[ -x $ASP_BIN ]]; then
    mkdir -p "$RUN/proj" && cd "$RUN/proj"
    set +e; "$ASP_BIN" install ticket-triage >"$OUT" 2>"$ERR"; RC=$?; set -e
    cd "$RUN"
    if [[ $RC == 0 ]]; then record PASS "asp installs the skill promptel published"; else record FAIL "asp installs the skill promptel published" "rc $RC"; fi
  fi
else
  check "publish without object storage stops at the upload" 3 '.errors[0].code == "PT703"' -- publish ticket.prompt --json
fi

log "agents, CI and sign-out"
check "logout --revoke" 0 '.data.revoked == true and .data.cleared >= 1' -- logout --revoke --json
check "whoami after logout" 0 '.data.signedIn == false' -- whoami --json
ASP_API_KEY=$KEY check "the revoked key is refused" 3 '.errors[0].code == "PT701"' -- whoami --json

check "login --no-wait (agents)" 0 '.data.status == "pending" and (.data.link | test("code=")) and (.data.userCode | length > 0)' -- login --no-wait --json
CODE=$(jq -r .data.userCode "$OUT")
expect "the device secret is not printed" bash -c "! grep -q device_code '$OUT'"
approve "$SESSION" "$CODE"
check "login --resume after approval" 0 '.data.status == "signed_in" and .data.via == "device"' -- login --resume --json
KEY2=$(sed -n 's/^token = "\(.*\)"/\1/p' "$ASP_CONFIG_DIR/config.toml" | head -1)
check "login --resume with nothing pending" 2 '.errors[0].code == "PT707"' -- login --resume --json

check "login --no-wait, then denied in the console" 0 '.data.status == "pending"' -- login --no-wait --json
CODE=$(jq -r .data.userCode "$OUT")
curl -sf -X POST "$API_URL/v1/auth/device/deny" -H "authorization: Bearer $SESSION" -H 'content-type: application/json' -d "{\"user_code\":\"$CODE\"}" >/dev/null
check "a denied sign-in says so" 3 '.errors[0].code == "PT704"' -- login --resume --json

check "login --timeout while nobody approves: still pending, resumable" 3 '.errors[0].code == "PT706" and .data.status == "pending"' -- login --timeout 1 --json

export ASP_CONFIG_DIR=$RUN/ci
printf %s "$KEY2" >"$RUN/key.txt"
set +e; node "$ROOT/bin/promptel.js" login --key-stdin --json <"$RUN/key.txt" >"$OUT" 2>"$ERR"; RC=$?; set -e
if [[ $RC == 0 ]] && jq -e '.data.via == "key"' "$OUT" >/dev/null; then record PASS "login --key-stdin (CI)"; else record FAIL "login --key-stdin (CI)" "rc $RC"; fi
set +e; echo aspk_not_a_real_key | node "$ROOT/bin/promptel.js" login --key-stdin --json >"$OUT" 2>"$ERR"; RC=$?; set -e
if [[ $RC == 3 ]] && jq -e '.errors[0].code == "PT701"' "$OUT" >/dev/null; then record PASS "a bad key is refused and not stored"; else record FAIL "a bad key is refused" "rc $RC"; fi
export ASP_CONFIG_DIR=$RUN/nothing
ASP_API_KEY=$KEY2 check "ASP_API_KEY with no config at all" 0 '.data.signedIn == true and .data.keySource == "ASP_API_KEY"' -- whoami --json
ASP_API_KEY=$KEY2 check "share with ASP_API_KEY" 0 '.ok' -- share ticket.prompt --json

mkdir -p "$RUN/serum"
printf 'token = "%s"\n' "$KEY2" >"$RUN/serum/config.toml"
ASP_CONFIG_DIR=$RUN/serum check "a serum-style login (top-level token) is used" 0 '.data.signedIn == true' -- whoami --json

echo
echo "$PASS passed, $FAIL failed"
[[ $FAIL == 0 ]] && echo "E2E OK"
exit $((FAIL > 0))
