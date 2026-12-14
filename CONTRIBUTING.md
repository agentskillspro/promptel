# Contributing

Thanks for helping. The short version:

1. `npm install`, then `npm test` and `npm run lint` must pass.
2. Read [AGENTS.md](AGENTS.md): every error needs a code in `src/errors.js`, every documented
   command is executed by the tests, and nothing may be parsed without being executed.
3. If you change what a command prints, run `npm run docs` and update the golden expectations.
4. Add a line to `CHANGELOG.md` under the unreleased version.

Bug reports are most useful with the `--json` output of the failing command and the prompt file.

## Finding something to work on

Open work is on the [AgentSkillsPro roadmap board](https://github.com/orgs/agentskillspro/projects/1). Issues labelled `good first issue` are small and self-contained; `agent-ready` issues name the files and say exactly when the work is done. Comment on an issue before you start so nobody duplicates the work, and link it from your PR.

Every PR gets a maintainer review, and contributors are credited in the release notes. See the [AgentSkillsPro call for contributors](https://github.com/agentskillspro/.github/discussions/3) and the [Open Source Mentorship Programme](https://github.com/agentskillspro/.github/discussions/2) if you would like more structured help. Questions go to [Q&A](https://github.com/agentskillspro/promptel/discussions/categories/q-a).

Please report security problems privately through the Security tab, "Report a vulnerability" (see [SECURITY.md](SECURITY.md)), not in a public issue.
