# Changelog

## [Unreleased]

### Added
- Dependency-free `./ai-sdk` adapter for Vercel AI SDK call arguments and plain output JSON Schema.
- TextMate syntax highlighting for `.prompt` files, a local VS Code extension, and grammar snapshots for the examples.
- Provider presets for Mistral, DeepSeek and Gemini (OpenAI-compatible endpoint).
- A constrained plain-text commit-message example.

### Fixed
- `--params @file` errors now name the specific problem and the resolved path.

## [0.4.0] - 2026-12-10

A rewrite. 0.3 parsed much more than it ran: prompts without a Harmony section never reached a
model, and hooks, most techniques, constraints and output schemas were parsed and then ignored.
0.4 runs everything it accepts and rejects the rest with a coded error and a fix.

### Added
- `promptel validate|render|run|convert|compile|init|setup|mcp|share|publish|guide|explain|schema|doctor`.
- `--json` on every command: one envelope `{ok, command, version, data, errors, warnings, next}` on stdout, even on failure. Stable exit codes 0-4.
- Error codes (PT000-PT804) with line, column, hint and docs link; `promptel explain`.
- Typed params: `string`, `number`, `integer`, `boolean`, `any`, arrays, objects, string-literal enums; defaults; `///` descriptions. `--set` converts values to the declared type.
- `if` / `else if` / `else`, `for (x of ...)`, and a safe expression language (no `eval`).
- Output schemas, sent as structured output where the provider supports it and validated after the call (exit code 4 on mismatch).
- Providers: Anthropic (Claude Opus 5.5 by default), OpenAI, Groq, OpenRouter, Ollama, any OpenAI-compatible API, and an offline `mock`. `--dry-run` shows the exact request body.
- `compile --target skill|mcp|json`: Claude Agent Skills scored with pruf's rules (and checked by pruf when installed), MCP prompt definitions, JSON with params/output schemas.
- MCP server (`promptel mcp`): tools for every command, and every prompt file as an MCP prompt.
- `promptel setup`: installs promptel's own Agent Skill.
- AgentSkillsPro account commands: `login` (device code, with `--no-wait`/`--resume` for agents and `--key-stdin` for CI), `whoami`, `logout [--revoke]`, `share`, `shares [--delete]` and `publish`. The login lives in the shared `agentskillspro/config.toml`, so it is shared with asp, serum and skillsdbg.
- GitHub Action (`agentskillspro/promptel@v0.4.0`), listed on the GitHub Marketplace. It runs the promptel bundled with the action, so it needs no npm download.
- Packages beyond npm: PyPI (`pipx install promptel`, bringing its own Node.js), Homebrew (`agentskillspro/tap`), Scoop, the AUR, a Docker image on ghcr.io, and a standalone tarball on every GitHub release.
- Lossless `.prompt` <-> `.prompt.yml` conversion, enforced by property-based tests; `convert --check`.

### Changed
- Package renamed to `@agentskillspro/promptel`; `promptel` on npm forwards to it.
- The command line: `promptel -f x.prompt -p openai --params ...` is now `promptel run x.prompt --provider openai --params ...` (the old form prints the replacement).
- API keys come only from environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, ...).
- `meta.name` is now `meta.title`. YAML `body` is a list of nodes; steps have `title` and `body`. The 0.3 shapes still load, with warning PT802.
- `executePrompt()` now calls the model.
- Node 22.15 or newer.

### Removed
- Harmony Protocol support and the `harmony-protocol-js` dependency.
- `hooks`, `code(...)`, and the techniques that were never executed (`treeOfThoughts`, `reAct`, `selfConsistency`, `expertPrompting`, ...). They are rejected with PT105 / PT106.
- `-k/--api-key`, `--convert`, `-f`.
- The MkDocs site and the NudgeLang specifications (see the `v0.3.0-archive` tag).
