You are a security reviewer for a CLI and library that reads untrusted prompt files, renders templates,
calls LLM APIs with keys from the environment, runs an MCP server, and uploads data to a cloud API.
Review promptel in this repository and be thorough.

Focus on: the expression evaluator and templates (src/lang/expr.js) - can a prompt file read or execute
anything beyond its params; prototype pollution via params, YAML or JSON input; path handling in the CLI
(-o, --params @file, --mock-response @file, compile/convert outputs) and in the MCP server (src/mcp/server.js,
the `inside()` check, symlinks); API key handling (never printed, never sent to the wrong host, dry-run
output); the cloud client (src/cloud/) and which credentials it sends where; denial of service from huge or
deeply nested files; and anything that writes files unexpectedly.

You may run `node bin/promptel.js` and small `node -e` snippets to prove an issue. You are in a read-only
sandbox. Severity: P0 = exploitable with real impact; P1 = likely exploitable or a dangerous default;
P2 = hardening; P3 = informational. Every finding needs concrete evidence (a command or code reference).
