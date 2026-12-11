// The single source of truth for every diagnostic promptel emits.
// docs/errors.md and `promptel explain` are generated from this table, and a
// test fails if a code is used anywhere in src/ without an entry here.

export const DOCS_BASE = 'https://promptel.agentskillspro.com/docs/errors/';

/** Exit codes. Documented in the guide and the README; never renumber. */
export const EXIT = Object.freeze({
  OK: 0,
  INVALID: 1, // the prompt file or the params are wrong (or an internal error)
  USAGE: 2, // bad flag, missing file, malformed --params
  EXTERNAL: 3, // a provider or the AgentSkillsPro API failed, or is not configured
  OUTPUT: 4, // the model answered, but the answer failed the prompt's output schema
});

const E = 'error';
const W = 'warning';

/**
 * code -> { title, severity, exit, cause, fix }
 * `exit` is the process exit code when this diagnostic is the reason a command fails.
 */
export const CODES = Object.freeze({
  // --- usage -------------------------------------------------------------
  PT000: { title: 'Internal error', severity: E, exit: EXIT.INVALID,
    cause: 'promptel hit a bug it did not expect.',
    fix: 'Re-run with --json and report the output at https://github.com/agentskillspro/promptel/issues.' },
  PT001: { title: 'File not found or unreadable', severity: E, exit: EXIT.USAGE,
    cause: 'The path does not exist, is a directory where a file was expected, or cannot be read.',
    fix: 'Check the path. `promptel validate` accepts directories; the other commands need one prompt file.' },
  PT002: { title: 'Unknown or removed option', severity: E, exit: EXIT.USAGE,
    cause: 'The command line uses a flag that does not exist, or one that was removed in 0.4 (for example -f, -p, -k or --convert).',
    fix: 'Use the replacement shown in the hint, or run `promptel <command> --help`.' },
  PT003: { title: 'Invalid params input', severity: E, exit: EXIT.USAGE,
    cause: '--params is not valid JSON or not a JSON object, a --set is not key=value, or a value cannot be converted to the declared type.',
    fix: 'Pass --params \'{"name":"value"}\', --params @file.json, or --set name=value.' },
  PT004: { title: 'Cannot detect the file format', severity: E, exit: EXIT.USAGE,
    cause: 'The file is neither a .prompt file (starting with `prompt Name {`) nor a YAML mapping with a `name` key.',
    fix: 'Use the .prompt or .prompt.yml extension, or start the file with `prompt Name {`.' },
  PT005: { title: 'Output path already exists', severity: E, exit: EXIT.USAGE,
    cause: 'promptel never overwrites files unless asked.',
    fix: 'Pass --force to overwrite, or choose another path with -o.' },
  PT007: { title: 'Unknown error code', severity: E, exit: EXIT.USAGE,
    cause: '`promptel explain` was given a code that does not exist.',
    fix: 'Codes look like PT203. `promptel explain --all` lists every code.' },
  PT008: { title: 'File too large', severity: E, exit: EXIT.USAGE,
    cause: 'Prompt files are limited to 1 MB.',
    fix: 'Split the prompt, or move large inputs into params.' },
  PT009: { title: 'Cannot write the output', severity: E, exit: EXIT.USAGE,
    cause: 'The file or directory could not be created, for example because a parent path is a file or is not writable.',
    fix: 'Choose another output path.' },
  PT006: { title: 'Path outside the allowed directory', severity: E, exit: EXIT.USAGE,
    cause: 'The MCP server only reads and writes inside the directory it was started with (--dir).',
    fix: 'Use a path inside that directory, or restart the server with a wider --dir.' },

  // --- syntax ------------------------------------------------------------
  PT101: { title: 'Unexpected token', severity: E, exit: EXIT.INVALID,
    cause: 'The parser found something it did not expect at this position.',
    fix: 'Check the line and column in the message. A common cause is a missing `}` or a stray character.' },
  PT102: { title: 'Unterminated string or text block', severity: E, exit: EXIT.INVALID,
    cause: 'A "string" or a text`...` block is missing its closing quote or backtick.',
    fix: 'Close it. Inside a text block, write a literal backtick as \\`.' },
  PT103: { title: 'Unknown section or key', severity: E, exit: EXIT.INVALID,
    cause: 'The section or key is not part of the promptel language.',
    fix: 'Sections are meta, context, params, body, technique, constraints, output. See the hint for the closest match.' },
  PT104: { title: 'Duplicate name', severity: E, exit: EXIT.INVALID,
    cause: 'A section, param, field or key is declared twice.',
    fix: 'Remove or rename one of them.' },
  PT105: { title: 'Unsupported technique', severity: E, exit: EXIT.INVALID,
    cause: 'Only chainOfThought and fewShot are implemented. Other techniques (treeOfThoughts, reAct, selfConsistency, ...) were never executed by earlier versions and are rejected rather than silently ignored.',
    fix: 'Use chainOfThought or fewShot, or describe the approach in a text block.' },
  PT106: { title: 'Removed feature', severity: E, exit: EXIT.INVALID,
    cause: 'hooks, harmony, code(...) and similar constructs were removed in 0.4 because they were parsed but never executed.',
    fix: 'Delete the construct. See the hint for the replacement.' },
  PT107: { title: 'YAML syntax or shape error', severity: E, exit: EXIT.INVALID,
    cause: 'The YAML does not parse, or a key has the wrong kind of value (for example a list where a mapping is expected).',
    fix: 'Compare with `promptel convert <file.prompt> --to yaml`, which prints the canonical YAML shape.' },
  PT108: { title: 'More than one prompt in a file', severity: E, exit: EXIT.INVALID,
    cause: 'A file holds exactly one `prompt Name { ... }`.',
    fix: 'Split the prompts into separate files.' },
  PT109: { title: 'Invalid prompt name', severity: E, exit: EXIT.INVALID,
    cause: 'Prompt names start with a letter and contain only letters, digits and underscores.',
    fix: 'Rename the prompt, for example `prompt TicketSummary { ... }`.' },

  PT110: { title: 'Not in canonical form', severity: E, exit: EXIT.INVALID,
    cause: '`promptel convert --check` found that the file differs from how promptel would print it.',
    fix: 'Rewrite it with `promptel convert <file> --to <format> -o <file> --force`.' },

  // --- semantics ---------------------------------------------------------
  PT201: { title: 'Unknown or unsupported type', severity: E, exit: EXIT.INVALID,
    cause: 'Types are string, number, integer, boolean, any, T[], { field: T } and unions of string literals ("a" | "b").',
    fix: 'Use one of the supported types.' },
  PT202: { title: 'Default does not match the type', severity: E, exit: EXIT.INVALID,
    cause: 'The default value is not a valid value of the declared type (null is never a valid default).',
    fix: 'Change the default, or make the param optional with `name?: type` instead of defaulting to null.' },
  PT203: { title: 'Undeclared reference', severity: E, exit: EXIT.INVALID,
    cause: 'An expression refers to a param that is not declared, or to a name that is neither `params` nor a loop variable.',
    fix: 'Declare the param in `params { }`, or fix the spelling (see the hint).' },
  PT204: { title: 'Invalid expression or template', severity: E, exit: EXIT.INVALID,
    cause: 'An ${...} interpolation or an if/for expression does not parse. Expressions support params.x, loop variables, literals, ! && || == != < <= > >= + and a ? b : c. Function calls are not allowed.',
    fix: 'Simplify the expression. Compute complex values in your own code and pass them as params.' },
  PT205: { title: 'Unknown or invalid key value', severity: E, exit: EXIT.INVALID,
    cause: 'A meta or constraints key is unknown, or its value has the wrong type.',
    fix: 'meta: title, description, useWhen, slug, version, author, tags. constraints: model, maxTokens, temperature, topP, stop, effort.' },
  PT206: { title: 'Constraint out of range', severity: E, exit: EXIT.INVALID,
    cause: 'maxTokens must be a positive integer, temperature 0-2, topP 0-1, effort one of low, medium, high, xhigh, max.',
    fix: 'Use a value in range.' },
  PT207: { title: 'Invalid output section', severity: E, exit: EXIT.INVALID,
    cause: 'output.format must be "text", "markdown" or "json", and a schema needs format "json" and must be an object type.',
    fix: 'Set format: "json" and give an object schema, for example schema: { summary: string }.' },
  PT208: { title: 'Contradictory required flag', severity: E, exit: EXIT.INVALID,
    cause: 'A param is marked required but also has a default (YAML `required: true` with `default:`).',
    fix: 'A param with a default is never required. Remove one of the two.' },
  PT209: { title: 'Loop over a value that is not a list', severity: E, exit: EXIT.INVALID,
    cause: '`for (x of ...)` needs an array; the declared type of the expression is not an array.',
    fix: 'Declare the param as an array type such as string[].' },

  // --- params at render time ---------------------------------------------
  PT301: { title: 'Missing required param', severity: E, exit: EXIT.INVALID,
    cause: 'A param without a default and without `?` was not supplied.',
    fix: 'Pass it with --set name=value or --params. `promptel schema params <file>` lists them.' },
  PT302: { title: 'Param has the wrong type', severity: E, exit: EXIT.INVALID,
    cause: 'The supplied value does not match the declared type.',
    fix: 'Pass a value of the declared type. With --set, values are converted from text using the declared type.' },
  PT303: { title: 'Unknown param', severity: E, exit: EXIT.INVALID,
    cause: 'A param was supplied that the prompt does not declare.',
    fix: 'Remove it or fix the spelling (see the hint).' },
  PT304: { title: 'Loop over a value that is not a list', severity: E, exit: EXIT.INVALID,
    cause: 'At render time, the value a `for` loops over was not an array.',
    fix: 'Pass an array for that param.' },

  // --- providers ---------------------------------------------------------
  PT401: { title: 'No model provider configured', severity: E, exit: EXIT.EXTERNAL,
    cause: 'No --model was given, the file has no constraints.model, and no provider API key is set in the environment.',
    fix: 'Pass --model mock to try the prompt offline now. For real answers, the user sets ANTHROPIC_API_KEY, OPENAI_API_KEY or GROQ_API_KEY.' },
  PT402: { title: 'Unknown provider or model string', severity: E, exit: EXIT.USAGE,
    cause: 'Model strings look like provider/model, for example anthropic/claude-sonnet-5-5. The provider part is not known.',
    fix: 'Providers: anthropic, openai, groq, openrouter, ollama, openai-compatible, mock. `promptel doctor` lists them.' },
  PT403: { title: 'Provider rejected the credentials', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The API key is missing, wrong, or not allowed to use this model.',
    fix: 'Check the key in the environment variable named in the message.' },
  PT404: { title: 'Provider unavailable or rate limited', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The provider returned a rate-limit or server error.',
    fix: 'Wait and retry, or try another model.' },
  PT405: { title: 'The model refused', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The model declined to answer this request.',
    fix: 'Review the rendered prompt with `promptel render`.' },
  PT406: { title: 'Network error or timeout', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The request to the provider did not complete.',
    fix: 'Check connectivity and --base-url.' },
  PT407: { title: 'Bad request to the provider', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The provider rejected the request, often because the model name does not exist.',
    fix: 'Check the model name. The provider message is included.' },

  PT408: { title: 'Live model calls are disabled here', severity: E, exit: EXIT.USAGE,
    cause: 'This promptel MCP server was started without --allow-live, so its run tool only uses the offline mock model.',
    fix: 'Use model "mock", or restart the server with `promptel mcp --allow-live` if real model calls are intended.' },

  // --- output ------------------------------------------------------------
  PT501: { title: 'Model output is not JSON', severity: E, exit: EXIT.OUTPUT,
    cause: 'The prompt declares output format "json" but the answer did not parse as JSON.',
    fix: 'The raw answer is printed (data.text with --json). Tighten the instructions or use a model with structured output.' },
  PT502: { title: 'Model output does not match the schema', severity: E, exit: EXIT.OUTPUT,
    cause: 'The answer parsed as JSON but failed the output schema.',
    fix: 'The parsed answer is printed (data.output with --json); every violation is listed in data.outputErrors with --json.' },
  PT503: { title: 'Output truncated at maxTokens', severity: W, exit: EXIT.OUTPUT,
    cause: 'The model stopped because it reached the token limit.',
    fix: 'Raise constraints.maxTokens. For JSON output this is an error, because truncated JSON is invalid.' },

  // --- compile -----------------------------------------------------------
  PT601: { title: 'Invalid skill name', severity: E, exit: EXIT.INVALID,
    cause: 'Skill names are lowercase letters, digits and hyphens, at most 64 characters, with no leading, trailing or double hyphen.',
    fix: 'Set meta.slug, or rename the prompt.' },
  PT602: { title: 'Skill has no description', severity: E, exit: EXIT.INVALID,
    cause: 'A skill without a description is never chosen by the agent.',
    fix: 'Add meta.description (what it does) and meta.useWhen (when to use it).' },
  PT603: { title: 'Skill description too long or contains XML', severity: E, exit: EXIT.INVALID,
    cause: 'Descriptions are limited to 1024 characters and may not contain <tags>.',
    fix: 'Shorten meta.description and meta.useWhen.' },
  PT604: { title: 'Description does not say when to use the skill', severity: W, exit: EXIT.OK,
    cause: 'Agents pick skills by matching the description; one that does not say when to use it fires less often.',
    fix: 'Add meta.useWhen, for example useWhen: "the user asks to summarize a support ticket".' },
  PT605: { title: 'Reserved word in skill name', severity: W, exit: EXIT.OK,
    cause: 'Skill names containing "claude" or "anthropic" are reserved.',
    fix: 'Set meta.slug to a name without them.' },
  PT606: { title: 'Skill body is long', severity: W, exit: EXIT.OK,
    cause: 'The compiled body is over about 5,000 tokens, which costs context every time the skill loads.',
    fix: 'Move long examples out of the prompt.' },
  PT607: { title: 'pruf reported errors', severity: E, exit: EXIT.INVALID,
    cause: 'pruf (the AgentSkillsPro skill checker) found problems in the compiled skill.',
    fix: 'Read data.pruf.report. Run `pruf check <dir>` for details.' },
  PT608: { title: 'Description is thin', severity: W, exit: EXIT.OK,
    cause: 'The description is very short, so the agent has little to match against.',
    fix: 'Describe what the prompt does in a full sentence.' },

  // --- cloud -------------------------------------------------------------
  PT701: { title: 'Not signed in to AgentSkillsPro', severity: E, exit: EXIT.EXTERNAL,
    cause: 'share, shares and publish need an AgentSkillsPro account, and no credential for this server was found (or it was revoked).',
    fix: 'Run `promptel login` (the login is shared with asp, serum and skillsdbg), or set ASP_API_KEY in CI.' },
  PT702: { title: 'Server does not offer this feature', severity: E, exit: EXIT.EXTERNAL,
    cause: 'GET /v1/capabilities on the configured server does not list the capability this command needs.',
    fix: 'Check ASP_API_URL. Self-hosted servers may not offer sharing or publishing.' },
  PT704: { title: 'Sign-in was denied', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The sign-in request was rejected in the browser.',
    fix: 'Run `promptel login` again and approve it.' },
  PT705: { title: 'Sign-in expired', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The sign-in code expired before it was approved.',
    fix: 'Run `promptel login` again; codes are valid for a few minutes.' },
  PT706: { title: 'Sign-in still waiting for approval', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The sign-in has not been approved yet and --timeout ran out first.',
    fix: 'Approve it at the link shown, then run `promptel login --resume`.' },
  PT707: { title: 'No sign-in in progress', severity: E, exit: EXIT.USAGE,
    cause: '`promptel login --resume` found no sign-in started with `promptel login --no-wait`.',
    fix: 'Start one with `promptel login --no-wait`.' },
  PT703: { title: 'AgentSkillsPro API error', severity: E, exit: EXIT.EXTERNAL,
    cause: 'The API returned an error.',
    fix: 'The status and message are included. Retry, or report it if it persists.' },

  // --- warnings ----------------------------------------------------------
  PT801: { title: 'Setting ignored for this model', severity: W, exit: EXIT.OK,
    cause: 'The model does not accept this setting (for example temperature on models that reject sampling parameters), so promptel did not send it.',
    fix: 'Remove the constraint, or ignore the warning.' },
  PT802: { title: 'Legacy syntax normalized', severity: W, exit: EXIT.OK,
    cause: 'The file uses a 0.3-era shape that still works but is no longer canonical.',
    fix: 'Run `promptel convert <file> --to <same format> -o <file> --force` to rewrite it canonically.' },
  PT803: { title: 'Param declared but never used', severity: W, exit: EXIT.OK,
    cause: 'The param does not appear in any template or expression.',
    fix: 'Use it with ${params.name}, or remove it.' },
  PT805: { title: 'API key sent to a custom endpoint', severity: W, exit: EXIT.OK,
    cause: 'A provider key from the environment is being sent to the --base-url host instead of the provider\'s own API.',
    fix: 'Make sure you trust that host. Use PROMPTEL_API_KEY with openai-compatible for third-party endpoints.' },
  PT305: { title: 'Rendered prompt too large', severity: E, exit: EXIT.INVALID,
    cause: 'Rendering produced more than 2,000,000 characters or ran more than 100,000 loop iterations, usually because of nested loops over large lists.',
    fix: 'Pass smaller lists, or restructure the loops.' },
  PT804: { title: 'PROMPTEL_API_KEY is not used for this provider', severity: W, exit: EXIT.OK,
    cause: 'PROMPTEL_API_KEY only applies to openai-compatible endpoints, so that a prompt file cannot send it to a provider you did not choose.',
    fix: 'Set the provider variable instead, for example ANTHROPIC_API_KEY.' },
});

/**
 * A diagnostic: everything an agent needs to fix the problem without guessing.
 * Plain data, so it serializes straight into the --json envelope.
 */
export function diag(code, message, extra = {}) {
  const def = CODES[code];
  if (!def) throw new Error(`unknown diagnostic code ${code}`);
  const d = {
    code,
    severity: extra.severity || def.severity,
    message,
  };
  if (extra.file != null) d.file = extra.file;
  if (extra.line != null) d.line = extra.line;
  if (extra.col != null) d.col = extra.col;
  if (extra.path != null) d.path = extra.path;
  d.hint = extra.hint != null ? extra.hint : def.fix;
  d.docs = DOCS_BASE + '#' + code.toLowerCase();
  return d;
}

export function isError(d) {
  return d.severity === 'error';
}

/** Exit code for a set of diagnostics: the first error's exit code, else 0. */
export function exitFor(diagnostics) {
  const first = diagnostics.find(isError);
  return first ? CODES[first.code].exit : EXIT.OK;
}

/** Thrown by library functions; carries diagnostics so callers can inspect them. */
export class PromptelError extends Error {
  constructor(diagnostics, data) {
    const list = Array.isArray(diagnostics) ? diagnostics : [diagnostics];
    const first = list.find(isError) || list[0];
    super(first ? `${first.code}: ${first.message}` : 'promptel error');
    this.name = 'PromptelError';
    this.diagnostics = list;
    this.code = first ? first.code : 'PT000';
    this.exitCode = exitFor(list) || EXIT.INVALID;
    if (data !== undefined) this.data = data;
  }
}

export function fail(code, message, extra) {
  throw new PromptelError([diag(code, message, extra)]);
}

/** Levenshtein-based "did you mean" for hints. */
export function didYouMean(word, candidates) {
  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    const s = distance(word.toLowerCase(), c.toLowerCase());
    if (s < bestScore) {
      bestScore = s;
      best = c;
    }
  }
  if (best == null) return null;
  const limit = Math.max(2, Math.floor(word.length / 3));
  return bestScore <= limit ? best : null;
}

function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}
