The patch can silently change prompt behavior during format conversion, fail skill checks for valid paths, and report filtered model responses as successful. Focused tests passed, but the full suite could not run because the read-only sandbox prevented temporary directory creation.

Full review comments:

- [P2] Preserve context keys and order when converting to YAML — /home/dipankar/Github/promptel/src/source/print-yaml.js:14-16
  Converting a valid prompt with a `__proto__` context key silently drops that entry, because assigning a string to that key on a plain object does not create an own property. Integer-like keys also get reordered: context keys `"1"` then `"0"` render in the opposite order after conversion. Emit an ordered YAML mapping directly and test that conversion preserves the rendered system message, as required by [AGENTS.md:43](AGENTS.md#L43).

- [P2] Encode schema field names that collide with YAML shorthand — /home/dipankar/Github/promptel/src/source/print-yaml.js:56-63
  Converting a valid `.prompt` schema with a required field named `"a?"` silently turns it into an optional field named `a`. A nested object with a literal `$type` field is likewise read as a field descriptor instead of an object. Use an unambiguous representation for these schemas and add round-trip tests for both cases ([AGENTS.md:43](AGENTS.md#L43)).

- [P2] Process each validated prompt path as a single argument — /home/dipankar/Github/promptel/action.yml:81-84
  When `compile-skills` is enabled, validation can succeed for a file such as `prompts/customer support.prompt`, but `for f in $files` splits the path and compilation fails on the resulting fragments. Iterate over the JSON array directly or use a delimiter-safe loop so the exact paths returned by validation reach `compile`.

- [P2] Omit stop sequences for OpenAI models that reject them — /home/dipankar/Github/promptel/src/providers/openai.js:46-46
  A valid prompt with `constraints.stop` sends `stop` unconditionally to OpenAI, so runs against `o3` or `o4-mini` fail even though the SDK documents that those models do not support the parameter. Apply a model-specific check and emit `PT801` when dropping it, as the adapter already does for unsupported sampling settings.

- [P2] Report filtered completions as failures — /home/dipankar/Github/promptel/src/providers/openai.js:92-97
  If an OpenAI-compatible endpoint returns `finish_reason: 'content_filter'` without `message.refusal`, a text or Markdown run can exit successfully with an empty or partial answer. Treat that finish reason as `PT405` even when there is no refusal message so callers can distinguish a blocked response from a completed one.

- [P2] Apply the Markdown output setting to live requests — /home/dipankar/Github/promptel/src/run.js:32-36
  Direct runs send identical provider requests for `output.format: "markdown"` and `output.format: "text"` unless the prompt separately asks for Markdown. Skill compilation already adds that instruction, so use it in live requests too and cover it with a dry-run test rather than silently ignoring an accepted setting ([AGENTS.md:43](AGENTS.md#L43)).

- [P2] Count renderer-generated text toward the output limit — /home/dipankar/Github/promptel/src/lang/render.js:119-123
  The character counter only charges template content, not generated markup, step labels, or separators. A loop containing a few-shot example with empty input and output can therefore produce several megabytes of markup without consuming any of the two-million-character budget. Charge generated text before joining it so the limit actually bounds the request.

- [P2] Ship the TypeScript declarations advertised by the package — /home/dipankar/Github/promptel/package.json:7-11
  The package advertises `index.d.ts` in both `types` and the root export, but that file is absent from the tree and there is no generation step before packing. Strict TypeScript consumers cannot resolve the advertised declarations. Ship the declaration file and verify it in the packed-package smoke test, or remove the declaration entry points if typings are not provided.

- [P3] Quote scalar strings in generated YAML prompts — /home/dipankar/Github/promptel/src/cli/commands.js:309-311
  `promptel init True --format yaml` succeeds but emits `title: True`, which YAML parses as a boolean and promptel rejects with `PT205`. The top-level name also loses its original casing. Serialize the generated name and title as YAML strings so every name accepted by `init` produces a valid scaffold.

- [P3] Preserve description whitespace in DSL round trips — /home/dipankar/Github/promptel/src/source/lexer.js:83-86
  YAML accepts parameter and field descriptions with trailing spaces, and the DSL printer writes those spaces into `///` lines, but the lexer strips them on reparse. For example, `description: "  padded  "` becomes `"  padded"`. Preserve the whitespace or normalize it consistently when both formats are parsed, and test the round trip ([AGENTS.md:43](AGENTS.md#L43)).

- [P3] Handle JSON mode before starting the MCP transport — /home/dipankar/Github/promptel/src/cli/index.js:232-236
  `promptel mcp --json` accepts the global flag but starts the stdio server without printing an envelope; with stdin left open, a wrapper waiting for JSON can hang. Handle JSON mode before connecting the transport, returning one envelope without mixing CLI output with MCP messages ([AGENTS.md:41](AGENTS.md#L41)).