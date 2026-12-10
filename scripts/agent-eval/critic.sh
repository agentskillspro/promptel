#!/usr/bin/env bash
# Codex critic passes: each persona reviews the repo read-only and returns
# structured findings (findings.schema.json).
#
#   scripts/agent-eval/critic.sh [repo-dir] [persona...]
#
# Default personas: cli-ergonomics agent-integration security.
# Output: <repo>/reports/critic/<persona>.json and reports/critic/critic.md
set -euo pipefail
EVAL="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "${1:-$EVAL/../..}" && pwd)"
shift || true
if [ "$#" -gt 0 ]; then PERSONAS=("$@"); else PERSONAS=(cli-ergonomics agent-integration security); fi
OUTDIR="${OUTDIR:-$REPO/reports/critic}"
mkdir -p "$OUTDIR"
for p in "${PERSONAS[@]}"; do
  (
    timeout "${TIMEOUT:-1500}" codex exec -s read-only -C "$REPO" --skip-git-repo-check --ephemeral --ignore-user-config \
      -c 'approval_policy="never"' \
      --output-schema "$EVAL/findings.schema.json" -o "$OUTDIR/$p.json" \
      "$(cat "$EVAL/personas/$p.md")

Return your result as JSON matching the provided schema, with persona set to \"$p\". Order findings by severity." \
      </dev/null >"$OUTDIR/$p.log" 2>&1 || echo "codex exited $? for $p" >>"$OUTDIR/$p.log"
    echo "$p done"
  ) &
done
wait
node "$EVAL/critic-report.mjs" "$OUTDIR"
