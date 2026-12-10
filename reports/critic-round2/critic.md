# Critic findings

P0: 0, P1: 9, P2: 20, P3: 3

## [P1] agent-integration/AI-01: `next` drops `--params -` when it tells an agent to replay JSON from stdin. This breaks the documented render-to-run wor

- **Area:** CLI recovery
- **File:** src/cli/params.js
- **Finding:** `next` drops `--params -` when it tells an agent to replay JSON from stdin. This breaks the documented render-to-run workflow and the no-key fallback.
- **Evidence:** Piping `{"ticket":"demo"}` to `node bin/promptel.js render examples/support_ticket.prompt --params - --json` succeeds. Piping it to `run` with the same flags and no key exits 3 with `PT401`. Both suggest `promptel run examples/support_ticket.prompt --model mock --json   # pipe the same input on stdin again`. Replaying that command exits 1 with `PT301` because the retry never reads stdin.
- **Fix:** Preserve `--params -` in `paramFlags`. Test both generated commands by replaying the original stdin and checking for exit 0.

## [P1] agent-integration/AI-02: The advertised tool schemas omit the `path` or `source` requirement, and the server does not enforce the constraints it 

- **Area:** MCP input contracts
- **File:** src/mcp/server.js
- **Finding:** The advertised tool schemas omit the `path` or `source` requirement, and the server does not enforce the constraints it does advertise. An ambiguous validation request can report success for a different prompt than the client intended to check.
- **Evidence:** With the MCP server rooted at `examples`, `tools/list` advertises neither input as required for `render`, but `render({})` returns `PT002`. `validate({path:"support_ticket.prompt",source:"prompt X {}"})` returns success for the inline prompt without checking the file. `render({path:123})` returns `PT000`, and a valid render request with an extra `typo` field succeeds despite `additionalProperties: false`.
- **Fix:** Encode mutually exclusive input forms in the tool schemas, retaining the no-argument directory scan for `validate`. Enforce those schemas before dispatch and return an actionable `PT002` naming the invalid field.

## [P1] cli-ergonomics/CLI-01: Combining the two stdin parameter modes silently replaces a supplied value with an empty string. The guide describes the

- **Area:** Parameter input
- **File:** src/cli/params.js
- **Finding:** Combining the two stdin parameter modes silently replaces a supplied value with an empty string. The guide describes the parameter input methods as combinable.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params - --stdin-param ticket --json <<< '{"ticket":"x"}'` exited 0 with `"ok": true`, `"ticket": ""`, and no warnings. The rendered user message omitted the ticket.
- **Fix:** Reject `--params -` with `--stdin-param` before reading stdin. Tell users to pair `--stdin-param` with `--params @file.json` or `--set` for the other values, and document the restriction.

## [P1] cli-ergonomics/CLI-02: The suggested mock run drops `--params -`, so following the guide’s advice to run the command in `next` fails even when 

- **Area:** Suggested commands
- **File:** src/cli/params.js
- **Finding:** The suggested mock run drops `--params -`, so following the guide’s advice to run the command in `next` fails even when the user supplies the same stdin.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params - --json <<< '{"ticket":"x"}'` succeeded and suggested `promptel run examples/support_ticket.prompt --model mock --json   # pipe the same input on stdin again`. The local equivalent, `node bin/promptel.js run examples/support_ticket.prompt --model mock --json <<< '{"ticket":"x"}'`, exited 1 with PT301, `missing required param \`ticket\``.
- **Fix:** Preserve `--params -` when building follow-up commands and keep the reminder to pipe the JSON again.

## [P1] security/SEC-01: A pre-existing dangling output symlink can let MCP compile create a file outside --dir. The symlink's target parent must

- **Area:** MCP filesystem isolation
- **File:** src/cli/files.js:80
- **Finding:** A pre-existing dangling output symlink can let MCP compile create a file outside --dir. The symlink's target parent must already exist and be writable. A process that can modify the workspace concurrently can also race checked paths before reads or writes.
- **Evidence:** realResolve() at lines 91–104 uses existsSync(), which returns false for dangling symlinks, then appends the unresolved path suffix to an ancestor. writeOutput() at lines 111–123 treats the destination as absent and follows the link when writing. MCP compile reaches that writer at src/mcp/server.js:175–179. MCP reads also reopen the original path after checking it at lines 117–126.
- **Fix:** Reject symlinks in output path components, including dangling links. Pin the root and use handle-relative, no-follow file operations where available, or use OS-level confinement for workspaces that other processes can modify. Apply the same confinement to directory discovery and reads.

## [P1] security/SEC-02: Provider keys are forwarded to custom base URLs without a transport or origin check. A prompt can also select a provider

- **Area:** Provider credential routing
- **File:** src/providers/index.js:61
- **Finding:** Provider keys are forwarded to custom base URLs without a transport or origin check. A prompt can also select a provider that receives the generic PROMPTEL_API_KEY when the caller leaves provider selection to the file.
- **Evidence:** src/providers/index.js:103–105 gives constraints.model precedence over environment defaults. Lines 129–151 pair the resolved URL with the credential and emit warnings without blocking the request. src/providers/openai.js:76–88 and src/providers/anthropic.js:93–103 pass the pair to their SDKs. The openai-compatible provider pairs PROMPTEL_BASE_URL with PROMPTEL_API_KEY. A prompt alone selects a registered provider and cannot supply an arbitrary URL.
- **Fix:** Bind credentials to approved HTTPS origins. Require an endpoint-specific credential for custom hosts, and let library or CLI callers constrain which providers untrusted prompts may select. Enforce the origin policy across redirects.

## [P1] security/SEC-03: Changing ASP_API_URL redirects an existing ASP_API_KEY to the new endpoint. A configuration change can therefore forward

- **Area:** Cloud credential routing
- **File:** src/cloud/config.js:34
- **Finding:** Changing ASP_API_URL redirects an existing ASP_API_KEY to the new endpoint. A configuration change can therefore forward a hosted-service credential to another HTTPS origin or to an HTTP loopback service.
- **Evidence:** src/cloud/config.js:34–46 independently selects the URL and the environment key, while saved TOML keys are matched against their configured URL. Lines 52–57 enforce a scheme and loopback rule. src/cloud/client.js:25–33 adds the bearer key to authenticated requests, and src/cloud/commands.js:41–44 and 85–92 use it for share and publish. The capability probe is unauthenticated and its result comes from the same configured endpoint.
- **Fix:** Scope environment credentials to an explicit origin, defaulting to the official service. Require a separately configured credential for self-hosted or loopback endpoints.

## [P1] security/SEC-04: The render budget leaves several expansion paths unmetered and checks ordinary text only after allocation. Repeated inte

- **Area:** Render denial of service
- **File:** src/lang/render.js:40
- **Finding:** The render budget leaves several expansion paths unmetered and checks ordinary text only after allocation. Repeated interpolation of a legitimate parameter can exhaust memory even with a source file below the size limit.
- **Evidence:** src/lang/render.js:54–58 constructs the entire system context outside the budget. Lines 85–87 check a text node after rendering it, and lines 101–114 omit budget charges for generated step titles, instructions, and few-shot examples. src/lang/expr.js:183–188 and 309–310 serialize values and join template parts before the caller can reject the result.
- **Fix:** Apply one incremental output budget to context, body, examples, separators, and expression conversion. Cap parameter string size and collection size before rendering, and stop expansion before building an oversized intermediate string.

## [P1] security/SEC-05: MCP validation and prompt discovery bypass the file size limits used by other MCP tools. An explicitly selected in-root 

- **Area:** Unbounded validation and discovery
- **File:** src/mcp/server.js:133
- **Finding:** MCP validation and prompt discovery bypass the file size limits used by other MCP tools. An explicitly selected in-root special file can block synchronous validation, and large files or directory trees can monopolize the server or exhaust memory.
- **Evidence:** src/mcp/server.js:106–126 checks regular-file status and size for readInput(). Inline validate at line 135, file validate at line 144, and prompt discovery at line 205 bypass it. src/cli/files.js:39–54 accepts any explicitly supplied non-directory entry, and lines 57–70 cap traversal depth alone. CLI validate also directly reads collected paths at src/cli/commands.js:53–63.
- **Fix:** Share a bounded regular-file reader across validation, prompt discovery, and normal input. Enforce per-request limits on inline bytes, files visited, total bytes, and diagnostics. Apply limits before allocating transport messages where possible.

## [P2] agent-integration/AI-03: The no-key response offers a working mock retry, but the hint and explanation lead with credential setup. The skill also

- **Area:** Offline onboarding
- **File:** skill/promptel/SKILL.md, src/guide.md, src/providers/index.js, src/errors.js
- **Finding:** The no-key response offers a working mock retry, but the hint and explanation lead with credential setup. The skill also gives a live run command directly after the offline example and offers asking the user to set a key as a routine fix.
- **Evidence:** With provider variables cleared, `node bin/promptel.js run examples/support_ticket.prompt --params @examples/support_ticket.params.json --json` exits 3 with `PT401`. The hint opens with `set ANTHROPIC_API_KEY, OPENAI_API_KEY or GROQ_API_KEY`. The first `next` command adds `--model mock` and succeeds. `node bin/promptel.js explain PT401 --json` also puts credential setup first.
- **Fix:** Put the mock remedy first in the runtime hint, `explain`, and the skill and guide error tables. Place live setup and examples under a separate workflow for an explicitly requested real-model run.

## [P2] agent-integration/AI-04: MCP parameter errors send tool-only clients to CLI flags, and the server lacks a way to retrieve the parameter schema fo

- **Area:** MCP recovery and discovery
- **File:** src/mcp/server.js
- **Finding:** MCP parameter errors send tool-only clients to CLI flags, and the server lacks a way to retrieve the parameter schema for an arbitrary path or inline source.
- **Evidence:** MCP `render({path:"support_ticket.prompt"})` returns `PT301` with `pass it with --set ticket=... or --params '{"ticket": ...}'` and `next: []`. `tools/list` exposes no `schema` tool. The CLI equivalent, `node bin/promptel.js schema params examples/support_ticket.prompt --json`, provides the required `ticket` field, the `priority` enum and default, and the type of `areas`.
- **Fix:** Phrase tool diagnostics in terms of MCP arguments, such as `params.ticket`. Expose parameter and output schema inspection for both paths and inline source.

## [P2] agent-integration/AI-05: The guide's exit-code ranges misclassify real failures, and a normal setup path mistake is reported as an internal bug.

- **Area:** Exit codes and usage diagnostics
- **File:** src/guide.md, src/cli/commands.js, src/errors.js
- **Finding:** The guide's exit-code ranges misclassify real failures, and a normal setup path mistake is reported as an internal bug.
- **Evidence:** `node bin/promptel.js run examples/support_ticket.prompt --set ticket=demo --model nonexistent/test --json` exits 2 with `PT402`. `explain PT402 --json` also reports `data.exit: 2`, while the guide assigns exit 3 to PT4xx. `node bin/promptel.js setup --dir examples/support_ticket.prompt --json` exits 1 with `PT000` and `ENOTDIR`. Its hint tells the caller to rerun with `--json`, which it already supplied.
- **Fix:** Document exceptions to the range table and direct callers to the per-code exit mapping. Classify invalid output directories as usage errors and tell the caller to supply a directory.

## [P2] agent-integration/AI-06: A read-only validation suggests a write as its second follow-up, while the README overstates the protection against over

- **Area:** Suggested actions and side effects
- **File:** src/cli/commands.js, src/cli/files.js, README.md
- **Finding:** A read-only validation suggests a write as its second follow-up, while the README overstates the protection against overwrites.
- **Evidence:** `node bin/promptel.js validate examples/support_ticket.prompt --json` suggests `promptel compile examples/support_ticket.prompt --target skill --json`. `cmdCompile` writes to `skills/` by default and passes `allowGenerated: true`, which permits replacing a file containing the generated marker without `--force`. The guide documents that exception. The README's agent section says nothing is overwritten without `--force`.
- **Fix:** Suggest `compile --stdout --json` for preview after validation, or explicitly label the write action and its destination. Align the README with the guide's overwrite rules.

## [P2] agent-integration/AI-07: `doctor` can report no default selection even when `run` has a working environment-selected default.

- **Area:** Provider discovery
- **File:** src/cli/commands.js
- **Finding:** `doctor` can report no default selection even when `run` has a working environment-selected default.
- **Evidence:** With provider credentials cleared and `PROMPTEL_MODEL=mock`, `node bin/promptel.js doctor --json` reports `data.defaultSelection: null`. In the same environment, `node bin/promptel.js run examples/support_ticket.prompt --set ticket=demo --dry-run --json` reports `provider: "mock"` and `selectedBy: "PROMPTEL_MODEL"`.
- **Fix:** Use the run command's provider resolver for `doctor` and report the selection source. Label the result as the default for prompts without `constraints.model`.

## [P2] agent-integration/AI-08: The server returns the complete envelope twice for every tool result. Both copies can enter the model context in MCP hos

- **Area:** MCP output size
- **File:** src/mcp/server.js
- **Finding:** The server returns the complete envelope twice for every tool result. Both copies can enter the model context in MCP hosts that expose text and structured content.
- **Evidence:** An in-memory MCP `guide({})` call returned a 17,831-character JSON text block plus the same full guide in `structuredContent.data.markdown`. The tool response handler applies this duplication to every result. Render additionally repeats the user message in `data.text` and `data.request.messages[0].content`.
- **Fix:** Keep structured content canonical. Provide a compact text summary where host compatibility permits, and expose one canonical copy of rendered text in a versioned response shape.

## [P2] cli-ergonomics/CLI-03: Plain-text output errors refer to JSON envelope fields the user cannot see. Schema failures also hide the remaining viol

- **Area:** Output diagnostics
- **File:** src/cli/commands.js
- **Finding:** Plain-text output errors refer to JSON envelope fields the user cannot see. Schema failures also hide the remaining violations without explaining how to display them.
- **Evidence:** `node bin/promptel.js run examples/support_ticket.prompt --set ticket=x --model mock --mock-response '{}' --raw` exited 4 and printed `output.summary is required (and 2 more)` with the hint `the parsed answer is in data.output`. Repeating the command with `--json` exposed the other missing fields, `output.priority` and `output.nextAction`, in `data.outputErrors`.
- **Fix:** Print each violation to stderr or explicitly direct users to `--json` and `data.outputErrors`. Keep stdout suitable for piping.

## [P2] cli-ergonomics/CLI-04: `--quiet` is advertised as “only print errors,” but a successful validation still prints every file and the summary.

- **Area:** Quiet mode
- **File:** src/cli/index.js
- **Finding:** `--quiet` is advertised as “only print errors,” but a successful validation still prints every file and the summary.
- **Evidence:** `node bin/promptel.js validate --help` lists `-q, --quiet        only print errors`. `node bin/promptel.js validate examples --quiet` printed six `ok` rows and `6/6 valid, 0 errors, 0 warnings`.
- **Fix:** Suppress successful validation status output with `--quiet`. Define how quiet mode interacts with artifact-producing commands and JSON envelopes in the help.

## [P2] cli-ergonomics/CLI-05: The README promises that `render` shows exactly what the model receives. The CLI help correctly describes its output as 

- **Area:** Documentation
- **File:** README.md
- **Finding:** The README promises that `render` shows exactly what the model receives. The CLI help correctly describes its output as provider-neutral, and provider-specific dry runs can show a materially different schema.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --set ticket=x` showed `area?: string`. `node bin/promptel.js run examples/support_ticket.prompt --set ticket=x --model openai/gpt-5-mini --dry-run` showed `area` in the `required` array with type `string` or `null`.
- **Fix:** Describe `render` as the offline preview of interpolated messages and provider-neutral settings. Point to `run --dry-run --model provider/model` for the provider-specific request body.

## [P2] cli-ergonomics/CLI-06: The recommended first command cannot preview its template on stdout, which blocks the quick start in a read-only checkou

- **Area:** Scaffolding
- **File:** src/cli/index.js
- **Finding:** The recommended first command cannot preview its template on stdout, which blocks the quick start in a read-only checkout.
- **Evidence:** `node bin/promptel.js init TicketSummary --stdout` exited 2 with `unknown option '--stdout'`. `node bin/promptel.js init --help` offers a file destination but no preview. `node bin/promptel.js compile examples/support_ticket.prompt --stdout --pruf off` successfully printed the skill without writing it.
- **Fix:** Add `init --stdout` for both template formats and show it in the quick start.

## [P2] security/SEC-06: The cloud API can choose any HTTPS bundle upload host, and automatic redirects can move a share or bundle body beyond it

- **Area:** Cloud payload redirects
- **File:** src/cloud/commands.js:92
- **Finding:** The cloud API can choose any HTTPS bundle upload host, and automatic redirects can move a share or bundle body beyond its validated destination. This affects prompt or skill contents even when the transport strips the bearer header on a cross-origin redirect.
- **Evidence:** src/cloud/commands.js:92–102 checks the initial upload URL by string prefix and issues a PUT with the bundle and a content-type header. src/cloud/client.js:20–34 validates the initial API URL and leaves redirect behavior at the fetch default. A body-preserving redirect can forward a POST or PUT body. The bundle PUT itself does not attach ASP_API_KEY.
- **Fix:** Reject automatic redirects for uploads and authenticated cloud requests. Parse upload URLs, reject URL userinfo, and constrain upload origins to documented storage endpoints or an explicit deployment allowlist.

## [P2] security/SEC-07: Dry-run emits rendered request content, which can contain secrets passed as params. Raw URLs and remote error messages c

- **Area:** Secret disclosure in output
- **File:** src/run.js:36
- **Finding:** Dry-run emits rendered request content, which can contain secrets passed as params. Raw URLs and remote error messages create additional disclosure paths for URL credentials and secrets echoed by an endpoint.
- **Evidence:** src/run.js:38–49 returns the prepared body and a key-presence flag. src/cli/commands.js:106 and 120–121 expose resolved render params and replay inline flags in suggested commands. src/providers/index.js:139–146 and src/providers/openai.js:48–54 fall back to raw malformed URLs. src/cloud/commands.js:34–38 and 78–82 print the configured URL, and src/cloud/client.js:48–52 includes remote error text. Provider diagnostics also include SDK messages at src/providers/anthropic.js:83–90 and src/providers/openai.js:58–65.
- **Fix:** Validate and sanitize URLs before displaying them. Avoid replaying inline parameter values in suggested commands. Provide a metadata-only preview and make full request output explicit. Structure remote errors and redact known credential values before emitting diagnostics.

## [P2] security/SEC-08: The overwrite guard treats any occurrence of a public marker as proof that Promptel owns the file. The writer follows li

- **Area:** Unexpected filesystem writes
- **File:** src/cli/files.js:111
- **Finding:** The overwrite guard treats any occurrence of a public marker as proof that Promptel owns the file. The writer follows links and truncates existing files in place, so a linked destination can modify another pathname. An existing special file can also block the overwrite check.
- **Evidence:** src/cli/files.js:114–123 reads the existing destination before checking force, accepts existing.includes(GENERATED_MARK), and then performs an in-place writeFileSync(). CLI and MCP compile enable this at src/cli/commands.js:267–274 and src/mcp/server.js:175–179. CLI convert and init resolve caller-selected -o paths directly at src/cli/commands.js:200–207 and 364–366. Setup uses the same writer and separately rewrites AGENTS.md at lines 380–389.
- **Fix:** Require explicit overwrite permission for modified existing content. Reject special files and use exclusive creation for new outputs. For authorized replacements, use a temporary file and atomic replacement inside a verified directory. Keep deliberate absolute CLI destinations available.

## [P2] security/SEC-09: Explicit @file values and stdin can consume unbounded memory or block on special files. The CLI reads a mock fixture bef

- **Area:** CLI parameter and fixture files
- **File:** src/cli/params.js:12
- **Finding:** Explicit @file values and stdin can consume unbounded memory or block on special files. The CLI reads a mock fixture before it knows whether the selected provider or dry-run will use it.
- **Evidence:** src/cli/params.js:12–29 buffers all stdin chunks and calls readFileSync() on the resolved parameter path. src/cli/commands.js:128–150 eagerly reads --mock-response @file before runPrompt() resolves the provider and dry-run behavior. These paths originate from CLI arguments.
- **Fix:** Use bounded regular-file reads for @file, cap streamed stdin before concatenating it, and defer mock fixture loading until an actual mock run needs the response.

## [P2] security/SEC-10: Existing nesting limits miss left-associated expression chains and some paths through YAML parsing. Modest-size input ca

- **Area:** Parser and expression depth
- **File:** src/lang/expr.js:36
- **Finding:** Existing nesting limits miss left-associated expression chains and some paths through YAML parsing. Modest-size input can trigger stack exhaustion instead of a normal source diagnostic.
- **Evidence:** src/lang/expr.js:36–61 limits recursive descent but builds arbitrarily deep left-associated binary nodes. evaluate() and references() recurse over those nodes at lines 132–152 and 209–211. src/source/parse-yaml.js:14 invokes the YAML parser before Promptel depth checks, line 70 converts arbitrary value subtrees, and lines 339–349 recurse directly through mapping-form else-if nodes, bypassing the parseBody() depth guard at lines 285–289.
- **Fix:** Limit expression nodes and resulting AST depth, or traverse chains iteratively. Apply depth limits to every YAML body transition and arbitrary value subtree. Report resource-limit failures through normal diagnostics.

## [P2] security/SEC-11: The library accepts behavior-bearing JavaScript objects as parameters. Template evaluation can invoke caller-provided ge

- **Area:** Library parameter trust boundary
- **File:** src/lang/expr.js:119
- **Finding:** The library accepts behavior-bearing JavaScript objects as parameters. Template evaluation can invoke caller-provided getters or proxy traps, and interpolation can run a toJSON hook. This requires a host application to supply such an object.
- **Evidence:** src/lang/render.js:24–28 retains supplied objects after type checking, and src/lang/types.js:213–219 accepts any value for any. src/lang/expr.js:124–128 uses ordinary property reads and lines 183–188 call JSON.stringify(). Array index reads can also consult inherited slots on sparse JavaScript arrays.
- **Fix:** Define the untrusted-render contract in terms of inert data. Isolate object normalization at the host boundary or accept serialized JSON there. Require own array indices and avoid invoking serialization hooks on objects supplied through that boundary.

## [P2] security/SEC-12: The prompts/get handler copies undeclared argument keys into an ordinary object using assignment. An own __proto__ key c

- **Area:** MCP parameter prototype handling
- **File:** src/mcp/server.js:261
- **Finding:** The prompts/get handler copies undeclared argument keys into an ordinary object using assignment. An own __proto__ key can be silently dropped for string values or modify that object's local prototype if an object reaches the handler. The reviewed code does not establish global prototype pollution.
- **Evidence:** src/mcp/server.js:264–274 uses a plain object and assigns unknown keys before validation. src/lang/render.js:16–25 validates enumerated own keys and reads declared values with Object.hasOwn(). Parsed parameter declarations reserve __proto__, constructor, and prototype at src/source/parse-yaml.js:145–155. YAML mapping conversion defines colliding keys as own properties at node_modules/yaml/dist/nodes/addPairToJSMap.js:24–34.
- **Fix:** Reject undeclared arguments before copying them and use a null-prototype dictionary or explicit own-property definitions for untrusted parameter keys.

## [P2] security/SEC-13: A caller-supplied env object does not fully isolate the built-in Anthropic SDK from ambient process configuration. Proce

- **Area:** Provider SDK environment inheritance
- **File:** src/providers/anthropic.js:93
- **Finding:** A caller-supplied env object does not fully isolate the built-in Anthropic SDK from ambient process configuration. Process-wide custom headers can alter authentication or send additional credentials to a configured proxy beyond what Promptel's dry-run reports.
- **Evidence:** src/run.js:17–30 uses opts.env to resolve the key, but src/providers/anthropic.js:93–97 constructs the SDK with the key and URL alone. The installed SDK reads ANTHROPIC_CUSTOM_HEADERS at node_modules/@anthropic-ai/sdk/client.mjs:182–195 and includes configured default headers when building requests at lines 1043–1061.
- **Fix:** Use a controlled SDK transport that enforces approved destinations and outgoing authentication headers. Document which process-wide SDK settings remain active when a caller supplies env.

## [P2] security/SEC-14: Doctor gives the selected pruf executable the full environment and includes its stdout in the command result. Provider a

- **Area:** External command environment
- **File:** src/cli/commands.js:445
- **Finding:** Doctor gives the selected pruf executable the full environment and includes its stdout in the command result. Provider and cloud credentials are available to binaries resolved through PRUF_BIN or PATH.
- **Evidence:** src/cli/commands.js:459–472 passes env to spawnSync() and records stdout as the version. Compile already constructs a reduced environment at lines 239–241.
- **Fix:** Use the compile subprocess environment policy for doctor and retain only a bounded, validated version string.

## [P2] security/SEC-15: Once started with --allow-live, the MCP server lets any connected caller use available provider credentials. The instruc

- **Area:** MCP model authorization and cost
- **File:** src/mcp/server.js:155
- **Finding:** Once started with --allow-live, the MCP server lets any connected caller use available provider credentials. The instruction to ask first is advisory, and the server has no per-provider allowlist, spending limit, or request quota.
- **Evidence:** src/mcp/server.js:52 describes asking the user first. Lines 155–162 enforce only the startup switch and forward caller-selected models to runPrompt(). src/lang/validate.js:165 allows any positive integer for maxTokens. Without --allow-live, MCP blocks non-mock sends.
- **Fix:** Allow operators to restrict live providers and models, enforce token and request budgets, and keep approval in a trusted client or server authorization layer.

## [P3] agent-integration/AI-09: The blanket one-envelope promise omits the MCP exception documented in the guide. The CLI accepts `--json` on MCP startu

- **Area:** JSON protocol documentation
- **File:** README.md, llms.txt, src/schemas.js, src/guide.md
- **Finding:** The blanket one-envelope promise omits the MCP exception documented in the guide. The CLI accepts `--json` on MCP startup without surfacing that exception.
- **Evidence:** `node bin/promptel.js mcp --dir examples --json` accepted a non-interactive MCP initialization and `tools/list` exchange. Stdout contained two JSON-RPC replies with `jsonrpc`, `id` and `result`. `node bin/promptel.js schema envelope` describes a single CLI envelope and omits the stdio exception.
- **Fix:** State the MCP exception in the README, `llms.txt`, and schema description. Consider rejecting an explicit `mcp --json` with a usage envelope before opening the transport.

## [P3] cli-ergonomics/CLI-07: The missing params-file hint repeats syntax the user already got right and leaves out the reason the file could not be o

- **Area:** File diagnostics
- **File:** src/cli/params.js
- **Finding:** The missing params-file hint repeats syntax the user already got right and leaves out the reason the file could not be opened.
- **Evidence:** `node bin/promptel.js render examples/support_ticket.prompt --params @examples/missing.json` exited 2 with `cannot read params file examples/missing.json` and the hint `Pass --params '{"name":"value"}', --params @file.json, or --set name=value.`
- **Fix:** Distinguish a missing file from a permissions failure and suggest checking the path relative to the working directory when the file is missing.

## [P3] security/SEC-16: The containment check rejects legitimate in-root names beginning with two dots.

- **Area:** Path containment correctness
- **File:** src/cli/files.js:80
- **Finding:** The containment check rejects legitimate in-root names beginning with two dots.
- **Evidence:** src/cli/files.js:83–85 rejects any relative string starting with '..', including an ordinary child name with that prefix.
- **Fix:** Reject the parent component and relative paths beginning with the parent component plus the platform separator. Keep the separate absolute-path check.
