# CLI reference

<!-- Generated from the CLI's --help by `npm run docs`. Do not edit by hand. -->

```text
Usage: promptel [options] [command]

Write a prompt once as a typed .prompt file: validate it, run it on any model,
and ship it as a Claude Agent Skill or MCP prompt.

Options:
  -V, --version                   output the version number
  --json                          print one JSON envelope on stdout (also
                                  accepted after the command)
  -h, --help                      display help for command

Commands:
  validate [options] [paths...]   check prompt files for syntax, type and
                                  reference errors (no network)
  render [options] <file>         show the provider-neutral request (system,
                                  user text, settings, output schema) with
                                  params filled in; no network. For the exact
                                  HTTP body use run --dry-run
  run [options] <file>            render the prompt, call a model, and check the
                                  answer against the output section
  convert [options] <file>        convert between the .prompt and YAML formats
                                  (lossless), or check canonical formatting
  compile [options] <file>        compile to a Claude Agent Skill (SKILL.md), an
                                  MCP prompt, or JSON
  init [options] [name]           create a new prompt file from a template
                                  (never overwrites without --force)
  setup [options]                 install the promptel Agent Skill so Claude
                                  Code knows how to use promptel
  mcp [options]                   run an MCP server on stdio: tools for
                                  validate/render/run/convert/compile, and every
                                  prompt file as an MCP prompt
  share [options] <file>          upload a prompt to AgentSkillsPro and get a
                                  link that renders it (needs ASP_API_KEY)
  publish [options] <file>        compile to a skill and list it on the
                                  AgentSkillsPro marketplace (needs ASP_API_KEY)
  login [options]                 sign in to AgentSkillsPro (for share, shares
                                  and publish); the login is shared with asp,
                                  serum and skillsdbg
  whoami [options]                show which AgentSkillsPro workspace you are
                                  signed in to
  logout [options]                forget the stored AgentSkillsPro login for
                                  this server (shared with asp, serum and
                                  skillsdbg)
  shares [options]                list the prompts you have shared, or delete
                                  one
  guide [options]                 print the full reference for agents: language,
                                  commands, JSON output, error codes
  explain [options] [code]        explain an error code: cause and fix
  schema [options] <what> [file]  print a JSON Schema: the AST, the --json
                                  envelope, or a prompt's params/output
  doctor [options]                show which providers have keys, default
                                  models, pruf and AgentSkillsPro status
  help [command]                  display help for command

Workflow:
  1. promptel init TicketSummary                          scaffold ticket-summary.prompt
  2. promptel validate . --json                           check every prompt file
  3. promptel render ticket-summary.prompt --set input=hi --json
                                                          see the exact prompt, offline
  4. promptel run ticket-summary.prompt --set input=hi --model mock --json
                                                          try it offline (real: --model anthropic/claude-sonnet-5-5)
  5. promptel compile ticket-summary.prompt --target skill
                                                          ship it as a Claude Agent Skill

Agents: always pass --json, read "errors[].hint" and "next", and run `promptel guide`
for the full reference. Exit codes: 0 ok, 1 invalid file or params, 2 usage,
3 provider or AgentSkillsPro API, 4 model output failed the output schema.
```

## promptel validate

```text
Usage: promptel validate [options] [paths...]

check prompt files for syntax, type and reference errors (no network)

Arguments:
  paths              prompt files or directories (default: .)

Options:
  --json             print one JSON envelope on stdout (recommended for agents
                     and scripts)
  -q, --quiet        only print errors
  --no-color         disable color
  --format <format>  output format (choices: "text", "json", "github")
  --strict           treat warnings as errors
  -h, --help         display help for command

Examples:
  $ promptel validate . --json
  $ promptel validate prompts/support.prompt
  $ promptel validate prompts --format github    # GitHub Actions annotations
```

## promptel render

```text
Usage: promptel render [options] <file>

show the provider-neutral request (system, user text, settings, output schema)
with params filled in; no network. For the exact HTTP body use run --dry-run

Arguments:
  file                  prompt file

Options:
  --json                print one JSON envelope on stdout (recommended for
                        agents and scripts)
  -q, --quiet           only print errors
  --no-color            disable color
  --params <json>       params as a JSON object, @file.json, or - to read stdin
  --set <name=value>    set one param; the value is converted to the declared
                        type (repeatable) (default: [])
  --stdin-param <name>  read this param's value from stdin
  --text                print only the user message text
  -h, --help            display help for command

Examples:
  $ promptel render ticket.prompt --set ticket="Login fails" --json
  $ promptel render ticket.prompt --params @params.json --text > prompt.txt
  $ cat ticket.txt | promptel render ticket.prompt --stdin-param ticket
```

## promptel run

```text
Usage: promptel run [options] <file>

render the prompt, call a model, and check the answer against the output section

Arguments:
  file                    prompt file

Options:
  --json                  print one JSON envelope on stdout (recommended for
                          agents and scripts)
  -q, --quiet             only print errors
  --no-color              disable color
  --params <json>         params as a JSON object, @file.json, or - to read
                          stdin
  --set <name=value>      set one param; the value is converted to the declared
                          type (repeatable) (default: [])
  --stdin-param <name>    read this param's value from stdin
  -m, --model <model>     provider/model, e.g. anthropic/claude-sonnet-5-5,
                          openai/gpt-5-mini, mock
  --provider <name>       provider: anthropic, openai, groq, openrouter,
                          mistral, deepseek, gemini, ollama, openai-compatible,
                          mock
  --base-url <url>        API base URL (for ollama, openai-compatible, or a
                          proxy)
  --dry-run               show the request (host, body) without sending it
  --raw                   print only the answer (the text, or the JSON output)
  --mock-response <text>  with --model mock: answer with this text (or @file)
  -h, --help              display help for command

Examples:
  $ promptel run ticket.prompt --set ticket="Login fails" --model mock --json     # offline, no key
  $ ANTHROPIC_API_KEY=... promptel run ticket.prompt --set ticket="Login fails" --model anthropic/claude-sonnet-5-5 --json
  $ promptel run ticket.prompt --set ticket=x --model openai/gpt-5-mini --dry-run --json
  $ promptel run extract.prompt.yml --stdin-param text --raw < invoice.txt
```

## promptel convert

```text
Usage: promptel convert [options] <file>

convert between the .prompt and YAML formats (lossless), or check canonical
formatting

Arguments:
  file                 prompt file

Options:
  --json               print one JSON envelope on stdout (recommended for agents
                       and scripts)
  -q, --quiet          only print errors
  --no-color           disable color
  --to <format>        target format (default: the other one) (choices:
                       "prompt", "yaml")
  -o, --output <path>  write to this file instead of stdout
  --force              overwrite the output file
  --check              exit 1 if the file is not in canonical form (like a
                       formatter check)
  -h, --help           display help for command

Examples:
  $ promptel convert ticket.prompt --to yaml -o ticket.prompt.yml
  $ promptel convert ticket.prompt.yml --to prompt
  $ promptel convert ticket.prompt --check
```

## promptel compile

```text
Usage: promptel compile [options] <file>

compile to a Claude Agent Skill (SKILL.md), an MCP prompt, or JSON

Arguments:
  file                   prompt file

Options:
  --json                 print one JSON envelope on stdout (recommended for
                         agents and scripts)
  -q, --quiet            only print errors
  --no-color             disable color
  -t, --target <target>  what to produce (choices: "skill", "mcp", "json",
                         default: "skill")
  -o, --output <dir>     output directory (default: ./skills for skill, .
                         otherwise)
  --force                overwrite files not generated by promptel
  --stdout               print the result instead of writing files
  --pruf <mode>          also check the skill with pruf (choices: "auto", "off",
                         "npx", default: "auto")
  -h, --help             display help for command

Examples:
  $ promptel compile ticket.prompt --target skill --json        # writes skills/<slug>/SKILL.md
  $ promptel compile ticket.prompt --target skill -o .claude/skills
  $ promptel compile ticket.prompt --target mcp --stdout
```

## promptel init

```text
Usage: promptel init [options] [name]

create a new prompt file from a template (never overwrites without --force)

Arguments:
  name                 prompt name, e.g. TicketSummary (default: "MyPrompt")

Options:
  --json               print one JSON envelope on stdout (recommended for agents
                       and scripts)
  -q, --quiet          only print errors
  --no-color           disable color
  --format <format>    file format (choices: "prompt", "yaml", default:
                       "prompt")
  -o, --output <path>  file to create (default: <kebab-name>.prompt)
  --stdout             print the template instead of writing a file
  --force              overwrite an existing file
  -h, --help           display help for command

Examples:
  $ promptel init TicketSummary
  $ promptel init InvoiceExtractor --format yaml
```

## promptel setup

```text
Usage: promptel setup [options]

install the promptel Agent Skill so Claude Code knows how to use promptel

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  --user       install to ~/.claude/skills instead of ./.claude/skills
  --dir <dir>  install into <dir>/promptel/SKILL.md
  --agents-md  also add a short promptel section to AGENTS.md
  --force      overwrite a modified copy
  -h, --help   display help for command

Examples:
  $ promptel setup
  $ promptel setup --user
  $ promptel setup --agents-md
```

## promptel mcp

```text
Usage: promptel mcp [options]

run an MCP server on stdio: tools for validate/render/run/convert/compile, and
every prompt file as an MCP prompt

Options:
  --dir <dir>   directory the server may read and write (default: current
                directory)
  --allow-live  let the run tool call real models (it uses the mock model
                otherwise)
  -h, --help    display help for command

Examples:
  $ promptel mcp --dir prompts
  $ claude mcp add promptel -- npx -y @agentskillspro/promptel mcp
  $ codex mcp add promptel -- npx -y @agentskillspro/promptel mcp
```

## promptel login

```text
Usage: promptel login [options]

sign in to AgentSkillsPro (for share, shares and publish); the login is shared
with asp, serum and skillsdbg

Options:
  --json               print one JSON envelope on stdout (recommended for agents
                       and scripts)
  -q, --quiet          only print errors
  --no-color           disable color
  --no-wait            print the sign-in link and code, and return at once
                       (finish with --resume)
  --resume             wait for a sign-in started with --no-wait
  --timeout <seconds>  stop waiting after this long (the sign-in can still be
                       resumed)
  --key-stdin          store an API key read from stdin instead (for CI); it is
                       checked first
  -h, --help           display help for command

Examples:
  $ promptel login
  $ promptel login --no-wait --json        # agents: show the link to the user, then:
  $ promptel login --resume --json
  $ printf %s "$ASP_KEY" | promptel login --key-stdin
```

## promptel whoami

```text
Usage: promptel whoami [options]

show which AgentSkillsPro workspace you are signed in to

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  -h, --help   display help for command

Examples:
  $ promptel whoami
  $ promptel whoami --json
```

## promptel logout

```text
Usage: promptel logout [options]

forget the stored AgentSkillsPro login for this server (shared with asp, serum
and skillsdbg)

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  --revoke     also revoke the key on the server first
  --all        forget the logins for every server in the config
  -h, --help   display help for command

Examples:
  $ promptel logout
  $ promptel logout --revoke
```

## promptel share

```text
Usage: promptel share [options] <file>

upload a prompt to AgentSkillsPro and get a link that renders it (needs
ASP_API_KEY)

Arguments:
  file         prompt file

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  --dry-run    print what would be uploaded without uploading
  -h, --help   display help for command

Examples:
  $ promptel share ticket.prompt --json
  $ promptel share ticket.prompt --dry-run --json
```

## promptel shares

```text
Usage: promptel shares [options]

list the prompts you have shared, or delete one

Options:
  --json         print one JSON envelope on stdout (recommended for agents and
                 scripts)
  -q, --quiet    only print errors
  --no-color     disable color
  --delete <id>  delete this share so its link stops working
  -h, --help     display help for command

Examples:
  $ promptel shares --json
  $ promptel shares --delete pts_...
```

## promptel publish

```text
Usage: promptel publish [options] <file>

compile to a skill and list it on the AgentSkillsPro marketplace (needs
ASP_API_KEY)

Arguments:
  file                       prompt file

Options:
  --json                     print one JSON envelope on stdout (recommended for
                             agents and scripts)
  -q, --quiet                only print errors
  --no-color                 disable color
  --dry-run                  show the listing and bundle without uploading
  --private                  private listing (Enterprise)
  --skill-version <version>  listing version (default: meta.version or 1.0.0)
  --price-cents <n>          price in cents (default 0, free)
  --category <category>      marketplace category (default: "general")
  -h, --help                 display help for command

Examples:
  $ promptel publish ticket.prompt --dry-run --json
  $ promptel publish ticket.prompt --json
```

## promptel guide

```text
Usage: promptel guide [options]

print the full reference for agents: language, commands, JSON output, error
codes

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  -h, --help   display help for command

Examples:
  $ promptel guide
  $ promptel guide | less
```

## promptel explain

```text
Usage: promptel explain [options] [code]

explain an error code: cause and fix

Arguments:
  code         an error code such as PT203

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  --all        list every code
  -h, --help   display help for command

Examples:
  $ promptel explain PT203
  $ promptel explain --all --json
```

## promptel schema

```text
Usage: promptel schema [options] <what> [file]

print a JSON Schema: the AST, the --json envelope, or a prompt's params/output

Arguments:
  what         ast | envelope | params | output
  file         prompt file (for params and output)

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  -h, --help   display help for command

Examples:
  $ promptel schema envelope
  $ promptel schema params ticket.prompt --json
  $ promptel schema output invoice.prompt.yml
```

## promptel doctor

```text
Usage: promptel doctor [options]

show which providers have keys, default models, pruf and AgentSkillsPro status

Options:
  --json       print one JSON envelope on stdout (recommended for agents and
               scripts)
  -q, --quiet  only print errors
  --no-color   disable color
  -h, --help   display help for command

Examples:
  $ promptel doctor
  $ promptel doctor --json
```
