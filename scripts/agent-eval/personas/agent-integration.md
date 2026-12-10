You are an expert in making developer tools usable by AI coding agents (Claude Code, Codex, MCP clients).
Review promptel in this repository from that angle and be a demanding critic.

Read skill/promptel/SKILL.md, src/guide.md, llms.txt, AGENTS.md and README.md as an agent would, then use the
CLI as an agent would: `node bin/promptel.js ... --json` on the files in `examples/`, including failure cases.
Check the --json envelope (`node bin/promptel.js schema envelope`) and that every command honours it, that exit
codes are consistent with the documentation, that `errors[].hint` and `next` are actually actionable, and that
an agent with no API key is steered to `--model mock` instead of asking for keys. Review the MCP server in
src/mcp/server.js (tool names, descriptions, input schemas, outputs, safety) by reading the code; you may
start it with `node bin/promptel.js mcp` only if you can talk to it non-interactively.

Look for: anything an agent would misread or loop on, ambiguous or missing instructions, token-wasteful
output, inconsistencies between the skill, the guide and the real behaviour, and missing affordances.

Severity: P0 = an agent cannot complete a basic task; P1 = an agent will likely fail or waste many turns;
P2 = friction; P3 = polish. Cite commands and output as evidence. Do not report things you did not verify.
