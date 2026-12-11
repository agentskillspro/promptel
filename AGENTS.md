# AGENTS.md

Guidance for AI agents (and people) working on the promptel codebase. For *using* promptel,
read `src/guide.md` (printed by `promptel guide`).

## Commands

```sh
npm install
npm test               # node --test with coverage thresholds (85% lines)
npm run test:quick     # same tests, no coverage
npm run lint           # eslint
npm run docs           # regenerate docs/errors.md and docs/cli.md from the source
UPDATE_GOLDEN=1 npm run test:quick   # rewrite tests/golden/*.json after an intended output change
node bin/promptel.js validate examples --json
API_DIR=../api-claudeskillspro-com bash scripts/api-e2e.sh   # login/share/publish against a real local API (needs docker)
node scripts/build-dist.mjs        # the standalone bundle + tarball every non-npm channel installs
node scripts/build-pypi.mjs        # the PyPI wheel (uses nodejs-wheel-binaries for Node.js)
node scripts/render-packages.mjs   # Homebrew formula, Scoop manifest, AUR PKGBUILD for that tarball
```

Node >= 22.15. The package is ESM (`"type": "module"`).

## Layout

| Path | What |
|---|---|
| `src/source/` | lexer, `.prompt` parser, YAML parser, both printers, format detection (browser-safe) |
| `src/lang/` | types, expressions and templates, semantic validation, rendering (browser-safe) |
| `src/core.js` | `analyze` / `render` / `convert` on source text (browser-safe) |
| `src/compile/` | skill / MCP / JSON targets and the port of pruf's lint rules (browser-safe) |
| `src/providers/` | provider registry, Anthropic, OpenAI-compatible family, mock |
| `src/run.js` | render, call a provider, check the output |
| `src/cli/` | commander wiring, commands, the `--json` envelope |
| `src/mcp/server.js` | the MCP server |
| `src/cloud/` | AgentSkillsPro API: share and publish |
| `src/errors.js` | **every** diagnostic code, its exit code, cause and fix |
| `src/guide.md` | the agent-facing reference |
| `skill/promptel/SKILL.md` | promptel's own Agent Skill (installed by `promptel setup`) |
| `scripts/agent-eval/` | Codex-driven usability eval and critic passes |
| `packages/` | the npm alias, the PyPI package, the Docker image; `.github/workflows/release.yml` publishes them all |

## Rules

- Every new diagnostic gets a code in `src/errors.js` (with cause and fix) and appears in `docs/errors.md` (`npm run docs`). A test fails otherwise.
- Every command must work with `--json` and print exactly one envelope, even on failure. Golden tests in `tests/golden/` pin the envelopes.
- Every `promptel ...` line in a ```sh block of README.md, src/guide.md, skill/promptel/SKILL.md, llms.txt or docs/ is executed by `tests/doc-commands.test.js`. Don't document a flag that doesn't exist.
- Never add a feature that is parsed but not executed. If a construct is accepted, it must render, round-trip through both formats, and be tested.
- `src/source`, `src/lang`, `src/core.js` and `src/compile` must not import Node built-ins: the website playground bundles them.
- Keep `src/version.js`, `package.json` and `action.yml` versions in step (a test checks).
