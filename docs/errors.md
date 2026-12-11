# Error codes

<!-- Generated from src/errors.js by `npm run docs`. Do not edit by hand. -->

Every diagnostic promptel reports has a code, a hint, and a link here. `promptel explain <code>` prints the same text.

| Code | Severity | Exit | Title |
| --- | --- | --- | --- |
| [PT000](#pt000) | error | 1 | Internal error |
| [PT001](#pt001) | error | 2 | File not found or unreadable |
| [PT002](#pt002) | error | 2 | Unknown or removed option |
| [PT003](#pt003) | error | 2 | Invalid params input |
| [PT004](#pt004) | error | 2 | Cannot detect the file format |
| [PT005](#pt005) | error | 2 | Output path already exists |
| [PT007](#pt007) | error | 2 | Unknown error code |
| [PT008](#pt008) | error | 2 | File too large |
| [PT009](#pt009) | error | 2 | Cannot write the output |
| [PT006](#pt006) | error | 2 | Path outside the allowed directory |
| [PT101](#pt101) | error | 1 | Unexpected token |
| [PT102](#pt102) | error | 1 | Unterminated string or text block |
| [PT103](#pt103) | error | 1 | Unknown section or key |
| [PT104](#pt104) | error | 1 | Duplicate name |
| [PT105](#pt105) | error | 1 | Unsupported technique |
| [PT106](#pt106) | error | 1 | Removed feature |
| [PT107](#pt107) | error | 1 | YAML syntax or shape error |
| [PT108](#pt108) | error | 1 | More than one prompt in a file |
| [PT109](#pt109) | error | 1 | Invalid prompt name |
| [PT110](#pt110) | error | 1 | Not in canonical form |
| [PT201](#pt201) | error | 1 | Unknown or unsupported type |
| [PT202](#pt202) | error | 1 | Default does not match the type |
| [PT203](#pt203) | error | 1 | Undeclared reference |
| [PT204](#pt204) | error | 1 | Invalid expression or template |
| [PT205](#pt205) | error | 1 | Unknown or invalid key value |
| [PT206](#pt206) | error | 1 | Constraint out of range |
| [PT207](#pt207) | error | 1 | Invalid output section |
| [PT208](#pt208) | error | 1 | Contradictory required flag |
| [PT209](#pt209) | error | 1 | Loop over a value that is not a list |
| [PT301](#pt301) | error | 1 | Missing required param |
| [PT302](#pt302) | error | 1 | Param has the wrong type |
| [PT303](#pt303) | error | 1 | Unknown param |
| [PT304](#pt304) | error | 1 | Loop over a value that is not a list |
| [PT401](#pt401) | error | 3 | No model provider configured |
| [PT402](#pt402) | error | 2 | Unknown provider or model string |
| [PT403](#pt403) | error | 3 | Provider rejected the credentials |
| [PT404](#pt404) | error | 3 | Provider unavailable or rate limited |
| [PT405](#pt405) | error | 3 | The model refused |
| [PT406](#pt406) | error | 3 | Network error or timeout |
| [PT407](#pt407) | error | 3 | Bad request to the provider |
| [PT408](#pt408) | error | 2 | Live model calls are disabled here |
| [PT501](#pt501) | error | 4 | Model output is not JSON |
| [PT502](#pt502) | error | 4 | Model output does not match the schema |
| [PT503](#pt503) | warning | 4 | Output truncated at maxTokens |
| [PT601](#pt601) | error | 1 | Invalid skill name |
| [PT602](#pt602) | error | 1 | Skill has no description |
| [PT603](#pt603) | error | 1 | Skill description too long or contains XML |
| [PT604](#pt604) | warning | 0 | Description does not say when to use the skill |
| [PT605](#pt605) | warning | 0 | Reserved word in skill name |
| [PT606](#pt606) | warning | 0 | Skill body is long |
| [PT607](#pt607) | error | 1 | pruf reported errors |
| [PT608](#pt608) | warning | 0 | Description is thin |
| [PT701](#pt701) | error | 3 | Not signed in to AgentSkillsPro |
| [PT702](#pt702) | error | 3 | Server does not offer this feature |
| [PT704](#pt704) | error | 3 | Sign-in was denied |
| [PT705](#pt705) | error | 3 | Sign-in expired |
| [PT706](#pt706) | error | 3 | Sign-in still waiting for approval |
| [PT707](#pt707) | error | 2 | No sign-in in progress |
| [PT703](#pt703) | error | 3 | AgentSkillsPro API error |
| [PT801](#pt801) | warning | 0 | Setting ignored for this model |
| [PT802](#pt802) | warning | 0 | Legacy syntax normalized |
| [PT803](#pt803) | warning | 0 | Param declared but never used |
| [PT805](#pt805) | warning | 0 | API key sent to a custom endpoint |
| [PT305](#pt305) | error | 1 | Rendered prompt too large |
| [PT804](#pt804) | warning | 0 | PROMPTEL_API_KEY is not used for this provider |

## PT000

**Internal error** (error, exit code 1)

Cause: promptel hit a bug it did not expect.

Fix: Re-run with --json and report the output at https://github.com/agentskillspro/promptel/issues.

## PT001

**File not found or unreadable** (error, exit code 2)

Cause: The path does not exist, is a directory where a file was expected, or cannot be read.

Fix: Check the path. `promptel validate` accepts directories; the other commands need one prompt file.

## PT002

**Unknown or removed option** (error, exit code 2)

Cause: The command line uses a flag that does not exist, or one that was removed in 0.4 (for example -f, -p, -k or --convert).

Fix: Use the replacement shown in the hint, or run `promptel <command> --help`.

## PT003

**Invalid params input** (error, exit code 2)

Cause: --params is not valid JSON or not a JSON object, a --set is not key=value, or a value cannot be converted to the declared type.

Fix: Pass --params '{"name":"value"}', --params @file.json, or --set name=value.

## PT004

**Cannot detect the file format** (error, exit code 2)

Cause: The file is neither a .prompt file (starting with `prompt Name {`) nor a YAML mapping with a `name` key.

Fix: Use the .prompt or .prompt.yml extension, or start the file with `prompt Name {`.

## PT005

**Output path already exists** (error, exit code 2)

Cause: promptel never overwrites files unless asked.

Fix: Pass --force to overwrite, or choose another path with -o.

## PT007

**Unknown error code** (error, exit code 2)

Cause: `promptel explain` was given a code that does not exist.

Fix: Codes look like PT203. `promptel explain --all` lists every code.

## PT008

**File too large** (error, exit code 2)

Cause: Prompt files are limited to 1 MB.

Fix: Split the prompt, or move large inputs into params.

## PT009

**Cannot write the output** (error, exit code 2)

Cause: The file or directory could not be created, for example because a parent path is a file or is not writable.

Fix: Choose another output path.

## PT006

**Path outside the allowed directory** (error, exit code 2)

Cause: The MCP server only reads and writes inside the directory it was started with (--dir).

Fix: Use a path inside that directory, or restart the server with a wider --dir.

## PT101

**Unexpected token** (error, exit code 1)

Cause: The parser found something it did not expect at this position.

Fix: Check the line and column in the message. A common cause is a missing `}` or a stray character.

## PT102

**Unterminated string or text block** (error, exit code 1)

Cause: A "string" or a text`...` block is missing its closing quote or backtick.

Fix: Close it. Inside a text block, write a literal backtick as \`.

## PT103

**Unknown section or key** (error, exit code 1)

Cause: The section or key is not part of the promptel language.

Fix: Sections are meta, context, params, body, technique, constraints, output. See the hint for the closest match.

## PT104

**Duplicate name** (error, exit code 1)

Cause: A section, param, field or key is declared twice.

Fix: Remove or rename one of them.

## PT105

**Unsupported technique** (error, exit code 1)

Cause: Only chainOfThought and fewShot are implemented. Other techniques (treeOfThoughts, reAct, selfConsistency, ...) were never executed by earlier versions and are rejected rather than silently ignored.

Fix: Use chainOfThought or fewShot, or describe the approach in a text block.

## PT106

**Removed feature** (error, exit code 1)

Cause: hooks, harmony, code(...) and similar constructs were removed in 0.4 because they were parsed but never executed.

Fix: Delete the construct. See the hint for the replacement.

## PT107

**YAML syntax or shape error** (error, exit code 1)

Cause: The YAML does not parse, or a key has the wrong kind of value (for example a list where a mapping is expected).

Fix: Compare with `promptel convert <file.prompt> --to yaml`, which prints the canonical YAML shape.

## PT108

**More than one prompt in a file** (error, exit code 1)

Cause: A file holds exactly one `prompt Name { ... }`.

Fix: Split the prompts into separate files.

## PT109

**Invalid prompt name** (error, exit code 1)

Cause: Prompt names start with a letter and contain only letters, digits and underscores.

Fix: Rename the prompt, for example `prompt TicketSummary { ... }`.

## PT110

**Not in canonical form** (error, exit code 1)

Cause: `promptel convert --check` found that the file differs from how promptel would print it.

Fix: Rewrite it with `promptel convert <file> --to <format> -o <file> --force`.

## PT201

**Unknown or unsupported type** (error, exit code 1)

Cause: Types are string, number, integer, boolean, any, T[], { field: T } and unions of string literals ("a" | "b").

Fix: Use one of the supported types.

## PT202

**Default does not match the type** (error, exit code 1)

Cause: The default value is not a valid value of the declared type (null is never a valid default).

Fix: Change the default, or make the param optional with `name?: type` instead of defaulting to null.

## PT203

**Undeclared reference** (error, exit code 1)

Cause: An expression refers to a param that is not declared, or to a name that is neither `params` nor a loop variable.

Fix: Declare the param in `params { }`, or fix the spelling (see the hint).

## PT204

**Invalid expression or template** (error, exit code 1)

Cause: An ${...} interpolation or an if/for expression does not parse. Expressions support params.x, loop variables, literals, ! && || == != < <= > >= + and a ? b : c. Function calls are not allowed.

Fix: Simplify the expression. Compute complex values in your own code and pass them as params.

## PT205

**Unknown or invalid key value** (error, exit code 1)

Cause: A meta or constraints key is unknown, or its value has the wrong type.

Fix: meta: title, description, useWhen, slug, version, author, tags. constraints: model, maxTokens, temperature, topP, stop, effort.

## PT206

**Constraint out of range** (error, exit code 1)

Cause: maxTokens must be a positive integer, temperature 0-2, topP 0-1, effort one of low, medium, high, xhigh, max.

Fix: Use a value in range.

## PT207

**Invalid output section** (error, exit code 1)

Cause: output.format must be "text", "markdown" or "json", and a schema needs format "json" and must be an object type.

Fix: Set format: "json" and give an object schema, for example schema: { summary: string }.

## PT208

**Contradictory required flag** (error, exit code 1)

Cause: A param is marked required but also has a default (YAML `required: true` with `default:`).

Fix: A param with a default is never required. Remove one of the two.

## PT209

**Loop over a value that is not a list** (error, exit code 1)

Cause: `for (x of ...)` needs an array; the declared type of the expression is not an array.

Fix: Declare the param as an array type such as string[].

## PT301

**Missing required param** (error, exit code 1)

Cause: A param without a default and without `?` was not supplied.

Fix: Pass it with --set name=value or --params. `promptel schema params <file>` lists them.

## PT302

**Param has the wrong type** (error, exit code 1)

Cause: The supplied value does not match the declared type.

Fix: Pass a value of the declared type. With --set, values are converted from text using the declared type.

## PT303

**Unknown param** (error, exit code 1)

Cause: A param was supplied that the prompt does not declare.

Fix: Remove it or fix the spelling (see the hint).

## PT304

**Loop over a value that is not a list** (error, exit code 1)

Cause: At render time, the value a `for` loops over was not an array.

Fix: Pass an array for that param.

## PT401

**No model provider configured** (error, exit code 3)

Cause: No --model was given, the file has no constraints.model, and no provider API key is set in the environment.

Fix: Pass --model mock to try the prompt offline now. For real answers, the user sets ANTHROPIC_API_KEY, OPENAI_API_KEY or GROQ_API_KEY.

## PT402

**Unknown provider or model string** (error, exit code 2)

Cause: Model strings look like provider/model, for example anthropic/claude-sonnet-5-5. The provider part is not known.

Fix: Providers: anthropic, openai, groq, openrouter, ollama, openai-compatible, mock. `promptel doctor` lists them.

## PT403

**Provider rejected the credentials** (error, exit code 3)

Cause: The API key is missing, wrong, or not allowed to use this model.

Fix: Check the key in the environment variable named in the message.

## PT404

**Provider unavailable or rate limited** (error, exit code 3)

Cause: The provider returned a rate-limit or server error.

Fix: Wait and retry, or try another model.

## PT405

**The model refused** (error, exit code 3)

Cause: The model declined to answer this request.

Fix: Review the rendered prompt with `promptel render`.

## PT406

**Network error or timeout** (error, exit code 3)

Cause: The request to the provider did not complete.

Fix: Check connectivity and --base-url.

## PT407

**Bad request to the provider** (error, exit code 3)

Cause: The provider rejected the request, often because the model name does not exist.

Fix: Check the model name. The provider message is included.

## PT408

**Live model calls are disabled here** (error, exit code 2)

Cause: This promptel MCP server was started without --allow-live, so its run tool only uses the offline mock model.

Fix: Use model "mock", or restart the server with `promptel mcp --allow-live` if real model calls are intended.

## PT501

**Model output is not JSON** (error, exit code 4)

Cause: The prompt declares output format "json" but the answer did not parse as JSON.

Fix: The raw answer is printed (data.text with --json). Tighten the instructions or use a model with structured output.

## PT502

**Model output does not match the schema** (error, exit code 4)

Cause: The answer parsed as JSON but failed the output schema.

Fix: The parsed answer is printed (data.output with --json); every violation is listed in data.outputErrors with --json.

## PT503

**Output truncated at maxTokens** (warning, exit code 4)

Cause: The model stopped because it reached the token limit.

Fix: Raise constraints.maxTokens. For JSON output this is an error, because truncated JSON is invalid.

## PT601

**Invalid skill name** (error, exit code 1)

Cause: Skill names are lowercase letters, digits and hyphens, at most 64 characters, with no leading, trailing or double hyphen.

Fix: Set meta.slug, or rename the prompt.

## PT602

**Skill has no description** (error, exit code 1)

Cause: A skill without a description is never chosen by the agent.

Fix: Add meta.description (what it does) and meta.useWhen (when to use it).

## PT603

**Skill description too long or contains XML** (error, exit code 1)

Cause: Descriptions are limited to 1024 characters and may not contain <tags>.

Fix: Shorten meta.description and meta.useWhen.

## PT604

**Description does not say when to use the skill** (warning, exit code 0)

Cause: Agents pick skills by matching the description; one that does not say when to use it fires less often.

Fix: Add meta.useWhen, for example useWhen: "the user asks to summarize a support ticket".

## PT605

**Reserved word in skill name** (warning, exit code 0)

Cause: Skill names containing "claude" or "anthropic" are reserved.

Fix: Set meta.slug to a name without them.

## PT606

**Skill body is long** (warning, exit code 0)

Cause: The compiled body is over about 5,000 tokens, which costs context every time the skill loads.

Fix: Move long examples out of the prompt.

## PT607

**pruf reported errors** (error, exit code 1)

Cause: pruf (the AgentSkillsPro skill checker) found problems in the compiled skill.

Fix: Read data.pruf.report. Run `pruf check <dir>` for details.

## PT608

**Description is thin** (warning, exit code 0)

Cause: The description is very short, so the agent has little to match against.

Fix: Describe what the prompt does in a full sentence.

## PT701

**Not signed in to AgentSkillsPro** (error, exit code 3)

Cause: share, shares and publish need an AgentSkillsPro account, and no credential for this server was found (or it was revoked).

Fix: Run `promptel login` (the login is shared with asp, serum and skillsdbg), or set ASP_API_KEY in CI.

## PT702

**Server does not offer this feature** (error, exit code 3)

Cause: GET /v1/capabilities on the configured server does not list the capability this command needs.

Fix: Check ASP_API_URL. Self-hosted servers may not offer sharing or publishing.

## PT704

**Sign-in was denied** (error, exit code 3)

Cause: The sign-in request was rejected in the browser.

Fix: Run `promptel login` again and approve it.

## PT705

**Sign-in expired** (error, exit code 3)

Cause: The sign-in code expired before it was approved.

Fix: Run `promptel login` again; codes are valid for a few minutes.

## PT706

**Sign-in still waiting for approval** (error, exit code 3)

Cause: The sign-in has not been approved yet and --timeout ran out first.

Fix: Approve it at the link shown, then run `promptel login --resume`.

## PT707

**No sign-in in progress** (error, exit code 2)

Cause: `promptel login --resume` found no sign-in started with `promptel login --no-wait`.

Fix: Start one with `promptel login --no-wait`.

## PT703

**AgentSkillsPro API error** (error, exit code 3)

Cause: The API returned an error.

Fix: The status and message are included. Retry, or report it if it persists.

## PT801

**Setting ignored for this model** (warning, exit code 0)

Cause: The model does not accept this setting (for example temperature on models that reject sampling parameters), so promptel did not send it.

Fix: Remove the constraint, or ignore the warning.

## PT802

**Legacy syntax normalized** (warning, exit code 0)

Cause: The file uses a 0.3-era shape that still works but is no longer canonical.

Fix: Run `promptel convert <file> --to <same format> -o <file> --force` to rewrite it canonically.

## PT803

**Param declared but never used** (warning, exit code 0)

Cause: The param does not appear in any template or expression.

Fix: Use it with ${params.name}, or remove it.

## PT805

**API key sent to a custom endpoint** (warning, exit code 0)

Cause: A provider key from the environment is being sent to the --base-url host instead of the provider's own API.

Fix: Make sure you trust that host. Use PROMPTEL_API_KEY with openai-compatible for third-party endpoints.

## PT305

**Rendered prompt too large** (error, exit code 1)

Cause: Rendering produced more than 2,000,000 characters or ran more than 100,000 loop iterations, usually because of nested loops over large lists.

Fix: Pass smaller lists, or restructure the loops.

## PT804

**PROMPTEL_API_KEY is not used for this provider** (warning, exit code 0)

Cause: PROMPTEL_API_KEY only applies to openai-compatible endpoints, so that a prompt file cannot send it to a provider you did not choose.

Fix: Set the provider variable instead, for example ANTHROPIC_API_KEY.
