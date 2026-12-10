You are reviewing the promptel CLI (a Node.js tool in this repository) as a senior CLI designer who has
shipped developer tools people love. Be a demanding critic.

Actually use the tool: run `node bin/promptel.js --help`, every subcommand's `--help`, and real commands
against the files in `examples/` (render, run with `--model mock`, validate, convert, compile with
`--stdout`, explain, schema, doctor). Try mistakes a user would make (typos in flags and param names,
missing files, wrong types, a broken prompt file) and judge the messages. You are in a read-only sandbox:
use `--stdout` or `--dry-run` rather than writing files.

Look for: confusing names or flags, inconsistent behaviour between commands, error messages that do not say
how to fix the problem, surprising defaults, output that is hard to read, anything documented in README.md or
src/guide.md that does not match what the CLI does, and missing features a user would expect on day one.

Severity: P0 = broken or data loss; P1 = a user will likely get stuck or misled; P2 = friction; P3 = polish.
Cite the exact command you ran and the relevant output as evidence. Do not report things you did not verify.
