# Contributing

Thanks for helping. The short version:

1. `npm install`, then `npm test` and `npm run lint` must pass.
2. Read [AGENTS.md](AGENTS.md): every error needs a code in `src/errors.js`, every documented
   command is executed by the tests, and nothing may be parsed without being executed.
3. If you change what a command prints, run `npm run docs` and update the golden expectations.
4. Add a line to `CHANGELOG.md` under the unreleased version.

Bug reports are most useful with the `--json` output of the failing command and the prompt file.
