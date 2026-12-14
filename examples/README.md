# Examples

Each example has a `*.params.json` with sample inputs, and CI checks that every one validates,
is canonically formatted, renders, runs against the offline mock model, and compiles to a
Claude Agent Skill scoring 100 under pruf's rules.

| File | What it shows |
| --- | --- |
| [support_ticket.prompt](support_ticket.prompt) | The flagship: enum param with a default, optional list, `if`/`else`, `for`, JSON output schema with field descriptions |
| [math_solver.prompt](math_solver.prompt) / [.prompt.yml](math_solver.prompt.yml) | The same prompt in both formats; `chainOfThought` steps with a nested `if` |
| [creative_writer.prompt](creative_writer.prompt) | An expert persona in `context`, a list of objects in the output schema |
| [doc_generator.prompt](doc_generator.prompt) | `fewShot` examples, a fenced code block inside a text block, Markdown output |
| [invoice_extractor.prompt.yml](invoice_extractor.prompt.yml) | Structured extraction in YAML: optional fields, a list of objects |
| [commit_message.prompt](commit_message.prompt) | `constraints` and plain-text output (the default); `run --dry-run` shows which settings are sent or dropped with `PT801` |

Try one:

```sh
promptel render support_ticket.prompt --params @support_ticket.params.json
promptel run support_ticket.prompt --params @support_ticket.params.json --model mock --json
promptel compile support_ticket.prompt --target skill --stdout
```
