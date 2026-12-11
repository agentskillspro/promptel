---
name: promptel
description: Write, validate, render and run typed prompt files (.prompt / .prompt.yml) with the promptel CLI, and compile them into Claude Agent Skills or MCP prompts. Use when the user asks to create, fix, test or run a prompt template, turn a prompt into a skill, convert a prompt between formats, or check prompt files in CI.
---

# promptel

promptel is a CLI for typed prompt files. Run it with Bash. If `promptel` is not
installed, use `npx -y @agentskillspro/promptel` in its place.

## Rules

- Pass `--json` to every command (not to `promptel mcp`) and read the envelope: `ok`, `data`, `errors[].hint`, `next`.
- Exit codes: 0 ok, 1 invalid file or params, 2 usage, 3 provider or API, 4 answer failed the output schema.
- Never ask the user for an API key or pass one as a flag. Keys come from environment variables.
- Use `--model mock` to try a prompt offline. Ask the user before `run` with a real model: it costs money.
- Compile skills with `promptel compile`; don't write SKILL.md by hand from a prompt file.
- Run `promptel guide` for the full language and command reference.

## Create and check a prompt

```sh
promptel init TicketSummary --json          # writes ticket-summary.prompt
promptel validate . --json                  # every *.prompt / *.prompt.yml under .
```

Fix every error using its `hint`, then validate again until `ok` is true.
`promptel explain PT203` explains any code.

## See and try it

```sh
promptel render ticket-summary.prompt --set input="hello" --json
promptel run ticket-summary.prompt --set input="hello" --model mock --json
promptel run ticket-summary.prompt --set input="hello" --model anthropic/claude-sonnet-5-5 --json
```

`render` shows the exact system and user text. `--set` converts values to the declared
type; `--params @file.json` takes JSON. `promptel schema params <file>` lists the params.

## Ship it

```sh
promptel compile ticket-summary.prompt --target skill --json    # skills/<slug>/SKILL.md, with a lint score
promptel compile ticket-summary.prompt --target skill -o .claude/skills --json
promptel convert ticket-summary.prompt --to yaml -o ticket-summary.prompt.yml --json
```

The compiled skill needs `meta.description` and `meta.useWhen` to score well.

## Language cheat sheet

```prompt
prompt Name {
  meta { title: "..."; description: "..."; useWhen: "the user asks ..."; }
  context { role: "You are ..."; }                 // the system prompt
  params {
    /// description
    text: string;                                  // required
    tone: "neutral" | "formal" = "neutral";        // enum with default
    tags?: string[];                               // optional
  }
  body {
    text`Summarize: ${params.text}`;
    if (params.tags) { text`Tags: ${params.tags}`; } else { text`No tags.`; }
    for (t of params.tags) { text`- ${t}`; }
    technique { chainOfThought { step("Plan") { text`...`; } } }
  }
  constraints { maxTokens: 1024; }
  output { format: "json"; schema: { summary: string, tags?: string[] }; }
}
```

Only chainOfThought and fewShot techniques exist. hooks and harmony were removed.

## Share or publish (needs an AgentSkillsPro login)

```sh
promptel whoami --json                 # data.signedIn
promptel login --no-wait --json        # show the user data.link and data.userCode
promptel login --resume --json         # after they approve it
promptel share ticket-summary.prompt --json
promptel publish ticket-summary.prompt --dry-run --json
```

The login is shared with asp, serum and skillsdbg. Never ask for a key in chat.

## Common errors

| Code | Fix |
|------|-----|
| PT101 | Syntax: check the line/column, often a missing `}` |
| PT103 | Unknown section or key: see the "did you mean" hint |
| PT105 / PT106 | Unsupported technique or removed feature: delete it |
| PT203 | Undeclared `params.x`: declare it or fix the spelling |
| PT301 / PT303 | Missing or unknown param: `promptel schema params <file>` |
| PT401 | No provider key: use `--model mock`, or ask the user to set one |
| PT502 | Answer does not match the output schema: see `data.output` |
| PT701 | Not signed in: `promptel login --no-wait --json`, then `--resume` |

Always show the user the command you ran and the relevant part of the output.
