# Critic findings

P0: 1, P1: 16, P2: 17, P3: 3

## [P0] security/SEC-01: A prompt-controlled slug can escape the selected output directory and the MCP server root. The JSON and MCP targets can 

- **Area:** CLI and MCP compile path traversal
- **File:** src/compile/index.js:137
- **Finding:** A prompt-controlled slug can escape the selected output directory and the MCP server root. The JSON and MCP targets can create files outside the intended directory without force. Force can replace existing files matching the generated suffix.
- **Evidence:** src/ast.js:71 returns meta.slug verbatim. src/lang/validate.js:58 checks its type but imposes no filename restrictions. src/compile/index.js:150 and :166 incorporate it into filenames. src/cli/commands.js:251–257 joins those names with the output directory. src/mcp/server.js:152–155 checks only outDir before joining the generated filename. The skill target has a separate slug check.
- **Fix:** Validate slugs as single portable filename components for every target. Validate each final destination against the selected output directory and, in MCP, the server root before opening it.

## [P1] agent-integration/AI-01: The CLI silently drops piped prompt text. Both documented stdin modes are broken through the normal entry point.

- **Area:** CLI input
- **File:** src/cli/params.js
- **Finding:** The CLI silently drops piped prompt text. Both documented stdin modes are broken through the normal entry point.
- **Evidence:** `printf 'Login is down\n' | node bin/promptel.js render examples/support_ticket.prompt --stdin-param ticket --json` exits 0 with `data.params.ticket: ""` and an empty ticket in the rendered text. `printf '{"ticket":"Login is down"}\n' | node bin/promptel.js run examples/support_ticket.prompt --params - --model mock --json` exits 2 with `PT003` and `Unexpected end of JSON input`. `readStdin` returns an empty string when `io.stdin` is absent, and `runCli` supplies no default stdin stream.
- **Fix:** Default the CLI input stream to `process.stdin`, preserve explicit test input overrides, and cover both modes through `bin/promptel.js` with real piped data.

## [P1] agent-integration/AI-02: The suggested mock run drops required inputs from a successful render when the caller combines documented parameter sour

- **Area:** CLI next actions
- **File:** src/cli/commands.js
- **Finding:** The suggested mock run drops required inputs from a successful render when the caller combines documented parameter sources.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params @examples/support_ticket.params.json --set priority=high --json` exits 0 and suggests `promptel run examples/support_ticket.prompt --set priority=high --model mock --json`. Running that command through `node bin/promptel.js` exits 1 with `PT301`, `missing required param ticket`.
- **Fix:** Preserve the params file and every override in the suggested command. When replay requires stdin, explain how to provide it again and avoid embedding its contents in the command.

## [P1] agent-integration/AI-03: Keyless failures bury the offline recovery command, and successful or failed mock runs steer agents toward setting crede

- **Area:** Offline recovery
- **File:** src/cli/commands.js
- **Finding:** Keyless failures bury the offline recovery command, and successful or failed mock runs steer agents toward setting credentials.
- **Evidence:** With provider keys and model selection variables unset, `node bin/promptel.js run examples/support_ticket.prompt --params @examples/support_ticket.params.json --json` exits 3 with `PT401`. Its hint lists key setup first and its only `next` is `promptel explain PT401`. Adding `--model mock` exits 0, but `next` is prose recommending `ANTHROPIC_API_KEY` and a real model. Adding `--mock-response '{}'` exits 4 with the same recommendation. The installed skill also gives asking the user to set a key as a PT401 remedy.
- **Fix:** Put a copyable retry with `--model mock` and the original input flags first for keyless runs. Leave `next` empty after a successful mock run unless there is a relevant command. On mock output failure, point to local schema inspection or fixture repair. Align the skill with that recovery path.

## [P1] agent-integration/AI-04: Appending `--json` to the documented GitHub validation invocation breaks machine parsing.

- **Area:** JSON envelope
- **File:** src/cli/index.js
- **Finding:** Appending `--json` to the documented GitHub validation invocation breaks machine parsing.
- **Evidence:** `node bin/promptel.js validate examples --format github --json` exits 0 and stdout starts with `ok    examples/creative_writer.prompt`. JSON parsing fails. `node bin/promptel.js validate examples --json` returns a valid envelope. The action handler switches to GitHub format after JSON mode has already been selected.
- **Fix:** Give explicit `--json` precedence, or reject conflicting output flags with a PT002 JSON envelope. Pin the chosen behavior in an output contract test.

## [P1] agent-integration/AI-05: Strict validation fails the process while the envelope and its follow-up commands report success.

- **Area:** Exit codes
- **File:** src/cli/commands.js
- **Finding:** Strict validation fails the process while the envelope and its follow-up commands report success.
- **Evidence:** Piping `prompt Warn { meta { name: "old"; } body { text\`x\`; } }` into `node bin/promptel.js validate /dev/stdin --strict --json` exits 1 with `ok: true`, `errors: []`, one PT802 warning, and `next` suggesting render and compile. This contradicts the envelope schema's exit-code description and gives agents two different workflow decisions.
- **Fix:** Represent a strict-mode failure as an error in the envelope and keep the underlying warning details available. Point the follow-up at the warning fix instead of suggesting downstream commands.

## [P1] agent-integration/AI-06: The guide’s main `.prompt` example fails when copied verbatim, producing misleading secondary errors about undeclared pa

- **Area:** Guide examples
- **File:** src/guide.md
- **Finding:** The guide’s main `.prompt` example fails when copied verbatim, producing misleading secondary errors about undeclared params.
- **Evidence:** Extracting the `prompt TicketTriage { ... }` block from `src/guide.md` and piping it into `node bin/promptel.js validate /dev/stdin --json` exits 1 with `PT101: expected a param name, found <` and four PT203 errors. Turning the `<-` annotations into `//` comments makes the same block validate with exit 0.
- **Fix:** Use valid comments in the block and include its literal contents in the documentation checks. The existing shell-command checks cannot catch syntax errors in a prompt source block.

## [P1] agent-integration/AI-07: `--dir` is presented as a filesystem boundary, but the implementation checks lexical paths only. A symlink can resolve o

- **Area:** MCP filesystem safety
- **File:** src/mcp/server.js
- **Finding:** `--dir` is presented as a filesystem boundary, but the implementation checks lexical paths only. A symlink can resolve outside the configured root.
- **Evidence:** Code review confirmed that `inside()` checks `path.resolve()` and `path.relative()` before the handlers use filesystem operations that follow symlinks. The compile handler checks `outDir` and then passes the joined destinations to `writeOutput`, which reads and writes through the filesystem without checking their resolved locations. The CLI help describes `--dir` as the directory the server may read and write.
- **Fix:** Enforce containment on resolved read targets and write destinations, including existing parent components. Reject symlinks where containment cannot be guaranteed and use OS-level isolation if the server promises a hard boundary.

## [P1] agent-integration/AI-08: The canonical-check hint recommends overwriting a `.prompt` file with YAML under its original extension.

- **Area:** Conversion recovery
- **File:** src/cli/commands.js
- **Finding:** The canonical-check hint recommends overwriting a `.prompt` file with YAML under its original extension.
- **Evidence:** `node bin/promptel.js convert examples/support_ticket.prompt --to yaml --check --json` exits 1 with PT110 and suggests `promptel convert examples/support_ticket.prompt --to yaml -o examples/support_ticket.prompt --force`. A non-writing conversion confirmed the resulting content is YAML. The write path warns about the extension mismatch and still proceeds.
- **Fix:** When the requested format differs from the source format, suggest a separate destination with the correct extension and omit `--force`. Reserve in-place formatting hints for same-format checks.

## [P1] cli-ergonomics/CLI-01: Combining a format check with a target format tells users to overwrite their source with YAML while keeping its `.prompt

- **Area:** Formatting and overwrite guidance
- **File:** src/cli/commands.js
- **Finding:** Combining a format check with a target format tells users to overwrite their source with YAML while keeping its `.prompt` extension.
- **Evidence:** `node bin/promptel.js convert examples/support_ticket.prompt --check` exited 0 with `examples/support_ticket.prompt is canonical`. Adding `--to yaml` exited 1 with `PT110` and the hint `rewrite it with: promptel convert examples/support_ticket.prompt --to yaml -o examples/support_ticket.prompt --force`. The overwrite command was not run.
- **Fix:** Have `--check` check the input’s own format. If `--to` requests a different format, reject the combination and suggest a conversion to a separate file with the correct extension.

## [P1] cli-ergonomics/CLI-02: The render-to-run handoff drops the params file whenever the user supplies a `--set` override.

- **Area:** Suggested follow-up commands
- **File:** src/cli/commands.js
- **Finding:** The render-to-run handoff drops the params file whenever the user supplies a `--set` override.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params @examples/support_ticket.params.json --set priority=low --json | node -p 'JSON.parse(require("fs").readFileSync(0)).next'` printed `promptel run examples/support_ticket.prompt --set priority=low --model mock --json`. Running `node bin/promptel.js run examples/support_ticket.prompt --set priority=low --model mock --json` exited 1 with `PT301 missing required param \`ticket\``.
- **Fix:** Preserve the params source and all overrides in the suggested command. For stdin-backed inputs, explain how to supply stdin again.

## [P1] cli-ergonomics/CLI-03: `validate --strict` reports success in the JSON envelope and file summary while returning a failure exit code. CI consum

- **Area:** Strict validation
- **File:** src/cli/commands.js
- **Finding:** `validate --strict` reports success in the JSON envelope and file summary while returning a failure exit code. CI consumers can reach opposite conclusions from the same run.
- **Evidence:** `node bin/promptel.js validate --strict --json <(printf '%s\n' 'prompt Legacy { meta { name: "Old name"; } }')` exited 1 with `"ok": true`, `"errors": []`, `"failed": 0`, and `PT802` under `warnings`. The same command without `--json` printed `1/1 valid, 0 errors, 1 warning` and exited 1.
- **Fix:** Promote warnings to errors for strict validation and derive the envelope, file summaries, human output, and exit status from that result.

## [P1] security/SEC-02: A symlink under the MCP root can point reads or writes outside it. This affects prompt reads, explicit validation target

- **Area:** MCP filesystem confinement
- **File:** src/mcp/server.js:91
- **Finding:** A symlink under the MCP root can point reads or writes outside it. This affects prompt reads, explicit validation targets, and compilation destinations, including dangling destination symlinks.
- **Evidence:** src/mcp/server.js:91–105 uses lexical containment and then opens the path. Validation passes the checked path to src/cli/files.js:37–51, where statSync follows a symlink supplied as the starting target. Recursive discovery skips symlink entries, but explicit targets still follow them. src/cli/files.js:79–88 checks existence and then writes through symlinks. A dangling final symlink can pass the existence check and cause creation of its target.
- **Fix:** Canonicalize the root and enforce containment across every path component, including newly created destinations. Use no-follow and exclusive file creation where supported. Where the served tree is concurrently writable by an untrusted party, use race-resistant filesystem operations or an OS sandbox.

## [P1] security/SEC-03: Provider credentials can be sent to an overridden host. OpenAI and Anthropic SDK environment overrides can also change t

- **Area:** Model credential routing and dry-run accuracy
- **File:** src/providers/index.js:129
- **Finding:** Provider credentials can be sent to an overridden host. OpenAI and Anthropic SDK environment overrides can also change the actual destination while dry-run reports the official host.
- **Evidence:** src/providers/index.js:61–64 and :129–142 choose credentials independently of the base URL, including the shared PROMPTEL_API_KEY fallback. src/providers/openai.js:48–55 and :76–85 and src/providers/anthropic.js:66–72 and :93–97 compute the preview host separately from SDK construction. With no explicit base URL, the installed SDK constructors read OPENAI_BASE_URL or ANTHROPIC_BASE_URL from the process environment. src/run.js:38–49 reports the prepared host.
- **Fix:** Resolve the endpoint once, use it for both preview and SDK construction, and bind credentials to its trusted origin. Require credentials configured specifically for custom endpoints. Explicitly pass SDK connection settings so ambient SDK defaults cannot change them.

## [P1] security/SEC-04: A routine CLI or library run can let an untrusted prompt choose the service that receives the rendered params and uses a

- **Area:** Provider selection and outbound authorization
- **File:** src/providers/index.js:104
- **Finding:** A routine CLI or library run can let an untrusted prompt choose the service that receives the rendered params and uses a configured credential. MCP starts with mock, but callers can select a live model without a server-side provider policy.
- **Evidence:** src/providers/index.js:104–117 gives constraints.model precedence over environment preferences and automatic provider selection. src/run.js:19–25 and :53 render params and send the result using that target. src/mcp/server.js:49–57 asks callers to get user approval in the tool description, while :137–140 forwards their model selection directly.
- **Fix:** Make allowed providers and endpoints a trusted caller or server setting. Treat prompt model declarations as preferences within that policy. Keep MCP offline unless the operator explicitly enables approved live providers.

## [P1] security/SEC-05: An environment-supplied ASP_API_KEY is sent to any configured ASP_API_URL, including a plaintext HTTP endpoint. Publish 

- **Area:** Cloud credentials and upload destinations
- **File:** src/cloud/config.js:34
- **Finding:** An environment-supplied ASP_API_KEY is sent to any configured ASP_API_URL, including a plaintext HTTP endpoint. Publish also accepts any server-supplied upload URL for the compiled skill.
- **Evidence:** src/cloud/config.js:34–46 binds saved file credentials to their configured URL but gives ASP_API_KEY no equivalent check. src/cloud/client.js:21–30 adds the bearer header to authenticated requests. The capability probe at :51–54 omits authentication. src/cloud/commands.js:92–104 sends the bundle to upload_url without attaching the ASP bearer header and without validating the destination or restricting redirects.
- **Fix:** Require HTTPS and bind the ASP key to a configured API origin. Validate the upload URL against an explicit storage policy, including redirect destinations, before sending the bundle.

## [P1] security/SEC-06: Small prompts can multiply rendering work and output through nested loops. Large files, deeply nested input, or a blocki

- **Area:** Denial of service
- **File:** src/lang/render.js:79
- **Finding:** Small prompts can multiply rendering work and output through nested loops. Large files, deeply nested input, or a blocking special file can also monopolize the MCP process.
- **Evidence:** src/lang/render.js:63–85 recursively renders and materializes every loop iteration with no work or output limit. src/lang/expr.js:33–94 and :183–205 recurse over expressions without a depth bound. src/mcp/server.js:100–105 and :173–185 synchronously read and parse files. The discovery depth filter at :178 runs after the walk and file-list allocation in src/cli/files.js:37–68.
- **Fix:** Bound input bytes, nesting, expression nodes, directory entries, render steps, and output bytes. Reject special files and use bounded reads. Isolate MCP parsing and rendering so a request that exceeds its budget can be terminated.

## [P2] agent-integration/AI-09: MCP source requirements and recovery hints make clients guess how to repair invalid calls.

- **Area:** MCP schemas and diagnostics
- **File:** src/mcp/server.js
- **Finding:** MCP source requirements and recovery hints make clients guess how to repair invalid calls.
- **Evidence:** In-memory `tools/list` shows no `path` or `source` requirement for `render`, `run`, `convert`, or `compile`. `render({})` returns PT002 with the hint `Use the replacement shown in the hint, or run promptel <command> --help.` A render missing `ticket` recommends the CLI's `--set` and `--params` flags. `validate` with both `path` and `source` silently validates the inline source.
- **Fix:** Express exactly one of `path` or `source` in the relevant tool schemas and enforce it at call time. Keep neither valid for directory-wide validation. Provide MCP-native hints such as `params.ticket` and `to: "yaml"`.

## [P2] agent-integration/AI-10: MCP compile can claim that it wrote a skill when lint errors prevented the write.

- **Area:** MCP output state
- **File:** src/mcp/server.js
- **Finding:** MCP compile can claim that it wrote a skill when lint errors prevented the write.
- **Evidence:** In-memory `compile({source: "prompt Demo {}", outDir: "."})` returns `ok: false`, PT602, and `data.written: true`. The code skips `writeOutput` when compile diagnostics contain an error and sets `written` from `!!args.outDir`.
- **Fix:** Derive `written` from completed writes. Distinguish preview files from written files so a client can decide whether there is an artifact to install.

## [P2] agent-integration/AI-11: Fetching a structured-output example as an MCP prompt loses the response format and schema.

- **Area:** MCP prompt output
- **File:** src/mcp/server.js
- **Finding:** Fetching a structured-output example as an MCP prompt loses the response format and schema.
- **Evidence:** In-memory `prompts/get` for `ticket-triage` with `ticket: "hello"` and `areas: "auth,billing"` returns system and user text with no JSON response instructions. `node bin/promptel.js schema output examples/support_ticket.prompt --json` exposes the triage schema, and the MCP `render` tool retains the output contract in its request.
- **Fix:** Include a compact response contract in the returned prompt messages when the source declares an output format or schema. Document which provider settings apply only to `run`.

## [P2] agent-integration/AI-12: Every MCP tool returns the same payload twice, and tool discovery declares no output schema.

- **Area:** MCP response size
- **File:** src/mcp/server.js
- **Finding:** Every MCP tool returns the same payload twice, and tool discovery declares no output schema.
- **Evidence:** In-memory `guide({})` returns 17,129 characters in `content[0].text` and about 17,091 characters in serialized `structuredContent` before transport encoding. `tools/list` returns no `outputSchema` for any of the six tools. The server instructs agents to call the full guide before writing a prompt.
- **Fix:** Publish the envelope as the MCP output schema and make structured content the primary client integration path. Offer a compact or topic-scoped guide lookup, and retain text compatibility where clients need it.

## [P2] agent-integration/AI-13: PT502 hides all but the first schema violation, leaving agents to infer the rest from the schema or retry.

- **Area:** Output validation diagnostics
- **File:** src/run.js
- **Finding:** PT502 hides all but the first schema violation, leaving agents to infer the rest from the schema or retry.
- **Evidence:** `node bin/promptel.js run examples/invoice_extractor.prompt.yml --params @examples/invoice_extractor.params.json --model mock --mock-response '{}' --json` exits 4 and reports `output.vendor is required (and 2 more)`. The hint only points to `data.output`, which is `{}`. The validator already computes the full list before the diagnostic selects its first entry.
- **Fix:** Return the failing paths and messages as structured data and include a `schema output <file> --json` follow-up. If a size cap is necessary, report the omitted count explicitly.

## [P2] agent-integration/AI-14: The universal `--json` instruction contradicts the MCP launch syntax and leaves the accepted flag placement implicit.

- **Area:** CLI and MCP discovery
- **File:** src/guide.md
- **Finding:** The universal `--json` instruction contradicts the MCP launch syntax and leaves the accepted flag placement implicit.
- **Evidence:** `node bin/promptel.js mcp --dir examples --json` exits 2 with a PT002 envelope saying `unknown option '--json'`. MCP startup reserves stdout for protocol messages. `node bin/promptel.js --json validate examples` also exits 2, while `node bin/promptel.js validate examples --json` succeeds. The guide, skill, README, and llms.txt tell agents to pass `--json` to every command.
- **Fix:** Document MCP stdio as a protocol exception everywhere the universal rule appears. Show `promptel <command> --json` as the supported CLI form, or accept `--json` before and after the subcommand.

## [P2] cli-ergonomics/CLI-04: `doctor` calls the OpenAI-compatible provider ready even when it lacks the base URL required to prepare a request.

- **Area:** Provider readiness
- **File:** src/cli/commands.js
- **Finding:** `doctor` calls the OpenAI-compatible provider ready even when it lacks the base URL required to prepare a request.
- **Evidence:** `node bin/promptel.js doctor` printed `ready   openai-compatible  default model default  (PROMPTEL_API_KEY)`. `node bin/promptel.js run examples/support_ticket.prompt --set ticket=x --provider openai-compatible --dry-run` exited 2 with `PT402 openai-compatible needs a base URL` and advised `--base-url` or `PROMPTEL_BASE_URL`.
- **Fix:** Show `needs base URL` when `PROMPTEL_BASE_URL` is missing, with the CLI flag as an alternative. Describe readiness in terms of configuration.

## [P2] cli-ergonomics/CLI-05: Help promises that `render` shows the exact model request, but it shows the provider-neutral request. A user inspecting 

- **Area:** Render versus provider dry run
- **File:** src/cli/index.js
- **Finding:** Help promises that `render` shows the exact model request, but it shows the provider-neutral request. A user inspecting structured output can see a different schema from the one the provider receives.
- **Evidence:** `node bin/promptel.js render --help` said `show the exact request the model would receive`. `node bin/promptel.js render examples/support_ticket.prompt --set ticket=x --json | node -p 'JSON.parse(require("fs").readFileSync(0)).data.request.output.schema'` showed `area` as a string outside `required`. `node bin/promptel.js run examples/support_ticket.prompt --set ticket=x --model openai/gpt-5-mini --dry-run --json` showed `area` as a required nullable field in the HTTP body.
- **Fix:** Use the guide’s term `provider-neutral request` in help and the README. Point users to `run --model … --dry-run` to inspect the provider-specific HTTP body.

## [P2] cli-ergonomics/CLI-06: `--format github` silently overrides `--json`, so a caller expecting the documented JSON envelope receives human-readabl

- **Area:** Machine-readable output
- **File:** src/cli/index.js
- **Finding:** `--format github` silently overrides `--json`, so a caller expecting the documented JSON envelope receives human-readable text.
- **Evidence:** `node bin/promptel.js validate examples --json --format github` exited 0 and printed `ok    examples/creative_writer.prompt` through `6/6 valid, 0 errors, 0 warnings`. No JSON envelope was emitted.
- **Fix:** Give `--json` precedence so stdout remains parseable, or reject conflicting output flags with a JSON usage error.

## [P2] cli-ergonomics/CLI-07: Forgetting the `@` on a params file produces a JSON syntax error whose hint never mentions file syntax.

- **Area:** Parameter file errors
- **File:** src/cli/params.js
- **Finding:** Forgetting the `@` on a params file produces a JSON syntax error whose hint never mentions file syntax.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params examples/support_ticket.params.json` exited 2 with `PT003 --params is not valid JSON: Unexpected token 'e'` and the hint `example: --params '{"name": "value"}'`. The same example rendered successfully with `--params @examples/support_ticket.params.json`.
- **Fix:** Include the `@` form in the parse-error hint. For path-like inputs, suggest adding `@` to the supplied argument.

## [P2] cli-ergonomics/CLI-08: The guide tells agents to pass `--json` to every command, but the MCP server rejects it and never starts.

- **Area:** MCP documentation
- **File:** src/guide.md
- **Finding:** The guide tells agents to pass `--json` to every command, but the MCP server rejects it and never starts.
- **Evidence:** `node bin/promptel.js mcp --json` exited 2 with `PT002` and `unknown option '--json'`. Its hint points to `promptel mcp --help`, which lists `--dir` and `--help`.
- **Fix:** Document `mcp` as a stdio protocol command with no CLI envelope flag. Scope the guide’s blanket flag advice to commands that support it.

## [P2] security/SEC-07: User-controlled keys can replace the prototype of individual objects. Strict output normalization can silently discard a

- **Area:** Prototype mutation and schema validation
- **File:** src/lang/types.js:195
- **Finding:** User-controlled keys can replace the prototype of individual objects. Strict output normalization can silently discard an undeclared __proto__ property before validation, and schema generation can omit a declared property with that name. I found no write to a shared prototype through JSON or YAML input.
- **Evidence:** src/lang/types.js:154–175 builds schema properties by assigning keys into ordinary objects. At :195–205, stripNulls copies parsed output into another ordinary object, invoking its inherited __proto__ setter for object-valued input. src/run.js:77–80 validates only after this copy. Similar assignments exist in src/lang/render.js:14–30, src/source/parse-prompt.js:371–378, and src/compile/index.js:19–23. YAML mappings use the installed YAML library’s own-property handling for __proto__.
- **Fix:** Use null-prototype dictionaries or define own data properties when copying untrusted keys. Preserve unknown keys through strict output normalization so validation can reject them. Apply a consistent reserved-name policy across declarations, parsers, and schemas.

## [P2] security/SEC-08: Auth credentials are excluded from ordinary model dry-run headers, but URL secrets, server-reflected credentials, and se

- **Area:** Secret disclosure in diagnostics and previews
- **File:** src/cloud/client.js:32
- **Finding:** Auth credentials are excluded from ordinary model dry-run headers, but URL secrets, server-reflected credentials, and sensitive prompt data can still reach stdout or stderr.
- **Evidence:** src/cloud/client.js:32 prints the full configured URL on connection failures and :44–48 forwards server error text. src/cloud/commands.js:34–38 and :78–82 expose the API URL in dry-run, and share dry-run includes the full source bundle. src/providers/openai.js:48–65 and src/providers/anthropic.js:75–90 can print invalid raw URLs or upstream error text. src/run.js:46–49 returns the full rendered body. src/cli/commands.js:118–122 repeats inline param values in suggested commands.
- **Fix:** Print sanitized origins, reject URL userinfo, and redact configured credentials at diagnostic boundaries. Make full request or bundle disclosure explicit and omit inline argument values from generated follow-up commands.

## [P2] security/SEC-09: The no-overwrite policy uses a non-atomic check and accepts a marker anywhere in an existing file as evidence of generat

- **Area:** Output overwrite semantics
- **File:** src/cli/files.js:77
- **Finding:** The no-overwrite policy uses a non-atomic check and accepts a marker anywhere in an existing file as evidence of generated ownership. Convert also bypasses force for an in-place conversion.
- **Evidence:** src/cli/files.js:79–88 reads the existing file, accepts any occurrence of Generated by promptel when allowGenerated is enabled, and later opens the path for writing. CLI compile and setup and MCP compile enable that option. src/cli/commands.js:187–193 automatically grants force when the output path equals the source path. src/cli/commands.js:369–373 directly rewrites AGENTS.md when the append option is requested.
- **Fix:** Use exclusive creation for new outputs and atomic replacement for authorized overwrites. Require force for destructive in-place conversion and use structured provenance if generated-file replacement remains automatic. Apply equivalent path and replacement checks to the setup append.

## [P2] security/SEC-10: Skill compilation can launch a PATH-resolved executable by default with the entire environment, including provider and c

- **Area:** External process and environment inheritance
- **File:** src/cli/commands.js:212
- **Finding:** Skill compilation can launch a PATH-resolved executable by default with the entire environment, including provider and cloud credentials. The explicit npx mode can execute an unpinned package.
- **Evidence:** src/cli/index.js:193 defaults --pruf to auto. src/cli/commands.js:207–225 uses PRUF_BIN or PATH discovery and passes the full environment to spawnSync. The npx mode passes an unversioned package with automatic installation. src/cli/commands.js:442–445 also invokes pruf during doctor.
- **Fix:** Make external linting opt-in, pass a minimal environment, and pin the package version used by npx. Apply the same trusted executable and environment policy to doctor.

## [P2] security/SEC-11: An untrusted filename can break the GitHub Actions annotation format because annotation properties are emitted without e

- **Area:** CI log command injection
- **File:** src/cli/output.js:48
- **Finding:** An untrusted filename can break the GitHub Actions annotation format because annotation properties are emitted without escaping. The bundled action uses this formatter when validating pull request files.
- **Evidence:** src/cli/output.js:48–56 escapes line breaks and percent signs in the diagnostic body, but inserts d.file directly into the property section. Filenames can carry newlines, commas, and colons. action.yml:46–57 sends this output directly to the runner.
- **Fix:** Escape each workflow-command property according to GitHub’s encoding rules, including percent signs, line breaks, commas, and colons. Cover filenames with these characters in formatter tests.

## [P2] security/SEC-12: Legacy migration hints interpolate caller-supplied values into suggested shell commands. A user or agent that runs the s

- **Area:** Command suggestions consumed by users or agents
- **File:** src/cli/legacy.js:34
- **Finding:** Legacy migration hints interpolate caller-supplied values into suggested shell commands. A user or agent that runs the suggestion can interpret shell syntax contained in those values.
- **Evidence:** src/cli/legacy.js:34–42 quotes file and param arguments but inserts the raw legacy conversion format and provider into the command hint. src/compile/index.js:112–113 embeds a raw input basename in a shell command inside the generated skill comment.
- **Fix:** Validate enumerated arguments before suggesting commands, quote every interpolated shell argument, and encode filenames safely for the surrounding Markdown comment. Prefer structured argument arrays for machine consumers.

## [P3] cli-ergonomics/CLI-09: When a malformed raw answer has no trailing newline, the diagnostic runs into it on a terminal, and the hint refers to a

- **Area:** Raw output diagnostics
- **File:** src/cli/output.js
- **Finding:** When a malformed raw answer has no trailing newline, the diagnostic runs into it on a terminal, and the hint refers to a field visible only in JSON mode.
- **Evidence:** `node bin/promptel.js run examples/support_ticket.prompt --set ticket=x --model mock --mock-response 'not JSON' --raw` exited 4. Combined output showed `not JSONerror PT501 the answer is not valid JSON`, followed by `hint: the raw answer is in data.text`.
- **Fix:** Keep raw stdout byte-for-byte intact. Add separation on stderr when both streams share a terminal and tailor the hint to raw mode.

## [P3] security/SEC-13: CLI @file options grant access to paths selected by the caller. An agent that forwards untrusted option values can read 

- **Area:** CLI file-argument trust boundary
- **File:** src/cli/params.js:21
- **Finding:** CLI @file options grant access to paths selected by the caller. An agent that forwards untrusted option values can read a local file and expose its contents in output or model input. The prompt format itself cannot select these files.
- **Evidence:** src/cli/params.js:21–37 resolves --params @file relative to cwd or accepts an absolute path, follows symlinks, and parses the contents as params. src/cli/commands.js:133–147 reads --mock-response @file before provider selection, even for a dry run or a non-mock provider. The mock provider returns the supplied file contents as its response.
- **Fix:** Treat CLI file arguments as trusted inputs in integrations. Defer mock response file reads until mock mode is selected and a response is needed. Offer a restricted mode for integrations that accept caller-controlled paths.

## [P3] security/SEC-14: File and JSON inputs cannot supply executable getters or methods. A JavaScript caller that supplies live objects can exp

- **Area:** Expression evaluator and library inputs
- **File:** src/lang/expr.js:110
- **Finding:** File and JSON inputs cannot supply executable getters or methods. A JavaScript caller that supplies live objects can expose getters, proxy traps, custom array methods, or serialization hooks to prompt-driven access.
- **Evidence:** src/lang/expr.js:82 rejects calls and :110–128 restricts generic property access to own keys and denies __proto__, constructor, and prototype. At :119 it still reads the property directly, and :174–179 invokes array mapping and JSON serialization. src/lang/render.js:25–29 stores accepted caller objects by reference, including values declared as any.
- **Fix:** Document that the library’s untrusted-data boundary expects plain JSON-compatible values. For hardened integrations, decode serialized data before rendering and keep live application objects out of template params.
