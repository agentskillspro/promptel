#!/usr/bin/env bash
# Codex agent-usability eval for promptel.
#
#   scripts/agent-eval/run.sh <mode> [task...]
#
# modes:
#   path   promptel is on PATH (from the npm pack tarball installed in the project)
#   npx    promptel is only in node_modules; the agent has to find it
#   mcp    no CLI on PATH; promptel is available as an MCP server only
#   setup  `promptel setup` was run beforehand; the task does not mention promptel
#
# Each task runs in a fresh project with no provider API keys, so nothing costs
# money and we learn whether the agent finds the offline mock model on its own.
# Results: scripts/agent-eval/runs/<timestamp>-<mode>/{<task>/score.json, summary.md}
set -euo pipefail

MODE="${1:-path}"
shift || true
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EVAL="$ROOT/scripts/agent-eval"
case "$MODE" in
  path|npx) DEFAULT=(t1-author t2-migrate t3-fix t4-structured t6-ci) ;;
  mcp) DEFAULT=(t5-mcp) ;;
  setup) DEFAULT=(setup-author) ;;
  *) echo "unknown mode $MODE" >&2; exit 2 ;;
esac
if [ "$#" -gt 0 ]; then TASKS=("$@"); else TASKS=("${DEFAULT[@]}"); fi
OUT="${OUT:-$EVAL/runs/$(date +%Y%m%d-%H%M%S)-$MODE}"
PARALLEL="${PARALLEL:-3}"
TIMEOUT="${TIMEOUT:-900}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

(cd "$ROOT" && npm pack --silent --pack-destination "$OUT" >/dev/null)
TARBALL="$(ls "$OUT"/agentskillspro-promptel-*.tgz | head -1)"
codex --version >"$OUT/codex-version" 2>/dev/null || true
echo "codex: $(cat "$OUT/codex-version")  tarball: $(basename "$TARBALL")  out: $OUT"

run_task() {
  local task="$1"
  local dir="$OUT/$task"
  local proj="$dir/proj"
  mkdir -p "$proj"
  if [ -d "$EVAL/fixtures/$task" ]; then cp -R "$EVAL/fixtures/$task/." "$proj/"; fi
  if [ "$task" = "t4-structured" ]; then cp "$EVAL/fixtures/invoice.txt" "$proj/"; fi
  (
    cd "$proj"
    git init -q
    npm init -y >/dev/null
    npm install --no-audit --no-fund --silent "$TARBALL" >/dev/null 2>&1
    # Look like a normal project using the published package: dependency pinned
    # to a version (not file:...), node_modules not committed.
    node -e 'const f="package.json";const p=JSON.parse(require("fs").readFileSync(f));p.dependencies["@agentskillspro/promptel"]=require("./node_modules/@agentskillspro/promptel/package.json").version;require("fs").writeFileSync(f,JSON.stringify(p,null,2)+"\n")'
    printf 'node_modules/\n' > .gitignore
    git add -A >/dev/null 2>&1 || true
  )
  local bin="$proj/node_modules/.bin"
  local path_env="$PATH"
  local extra=()
  case "$MODE" in
    path) path_env="$bin:$PATH" ;;
    setup)
      path_env="$bin:$PATH"
      (cd "$proj" && "$bin/promptel" setup --dir .agents/skills --agents-md >/dev/null && "$bin/promptel" setup >/dev/null)
      ;;
    mcp)
      extra=(-c 'mcp_servers.promptel.command="node"'
             -c "mcp_servers.promptel.args=[\"$proj/node_modules/@agentskillspro/promptel/bin/promptel.js\",\"mcp\",\"--dir\",\"$proj\"]")
      ;;
  esac
  local start end
  start=$(date +%s)
  env -u ANTHROPIC_API_KEY -u OPENAI_API_KEY -u GROQ_API_KEY -u OPENROUTER_API_KEY -u PROMPTEL_API_KEY -u ASP_API_KEY \
    PATH="$path_env" \
    timeout "$TIMEOUT" codex exec -s workspace-write -C "$proj" --skip-git-repo-check --ephemeral --ignore-user-config \
      -c 'approval_policy="never"' "${extra[@]}" --json -o "$dir/final.md" \
      "$(cat "$EVAL/tasks/$task.md")" </dev/null >"$dir/transcript.jsonl" 2>"$dir/stderr.log" || echo "codex exited $? for $task" >>"$dir/stderr.log"
  end=$(date +%s)
  echo $((end - start)) >"$dir/seconds"
  node "$EVAL/score.mjs" "$dir" "$task" "$MODE" >/dev/null
  echo "$task: $(node -e "const s=require('$dir/score.json');console.log(s.pass?'PASS':'FAIL', s.checks.filter(c=>!c.ok).map(c=>c.name).join(', '))")"
}

running=0
for t in "${TASKS[@]}"; do
  run_task "$t" &
  running=$((running + 1))
  if [ "$running" -ge "$PARALLEL" ]; then wait -n; running=$((running - 1)); fi
done
wait
node "$EVAL/score.mjs" --summary "$OUT" "$MODE"
echo "summary: $OUT/summary.md"
