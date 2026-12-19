// The promptel CLI. runCli(argv, io) -> exit code, testable in-process.
//
// Agent-first conventions (see src/guide.md):
// - --json on every command prints exactly one envelope on stdout, even on failure
// - exit codes: 0 ok, 1 invalid file/params, 2 usage, 3 provider/API, 4 output schema
// - never interactive; never overwrites without --force; keys only from the environment

import { Command, CommanderError, Option } from 'commander';
import { VERSION } from '../version.js';
import { diag, PromptelError, EXIT, isError } from '../errors.js';
import { envelope, exitCode, formatDiagnostic, formatGithub, useColor, color } from './output.js';
import { detectLegacy } from './legacy.js';
import { collectSet } from './params.js';
import * as C from './commands.js';

const WORKFLOW = `
Workflow:
  1. promptel init TicketSummary                          scaffold ticket-summary.prompt
  2. promptel validate . --json                           check every prompt file
  3. promptel render ticket-summary.prompt --set input=hi --json
                                                          see the exact prompt, offline
  4. promptel run ticket-summary.prompt --set input=hi --model mock --json
                                                          try it offline (real: --model anthropic/claude-sonnet-5-5)
  5. promptel compile ticket-summary.prompt --target skill
                                                          ship it as a Claude Agent Skill

Agents: always pass --json, read "errors[].hint" and "next", and run \`promptel guide\`
for the full reference. Exit codes: 0 ok, 1 invalid file or params, 2 usage,
3 provider or AgentSkillsPro API, 4 model output failed the output schema.
`;

const examples = (...lines) => `\nExamples:\n${lines.map((l) => `  $ ${l}`).join('\n')}\n`;

// Commander does not expose text added with addHelpText; keep it for --help --json.
const helpAfter = new WeakMap();

const PARAM_OPTS = (cmd) =>
  cmd
    .option('--params <json>', 'params as a JSON object, @file.json, or - to read stdin')
    .option('--set <name=value>', 'set one param; the value is converted to the declared type (repeatable)', collectSet, [])
    .option('--stdin-param <name>', 'read this param\'s value from stdin');

function jsonRequested(argv, env) {
  return argv.includes('--json') || argv.some((a) => a === '--format=json') || (argv.includes('--format') && argv[argv.indexOf('--format') + 1] === 'json') || env.PROMPTEL_JSON === '1';
}

export async function runCli(argv, io = {}) {
  const env = io.env || process.env;
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const ctx = { ...io, env, cwd: io.cwd || process.cwd(), stdout, stderr };
  if (ctx.stdinText === undefined && !ctx.stdin) ctx.stdin = process.stdin;
  const json = jsonRequested(argv, env);
  const c = color(useColor(stderr, env) && !argv.includes('--no-color'));
  let commandName = argv.find((a) => !a.startsWith('-')) || 'promptel';
  let format = json ? 'json' : 'text';

  const emit = (command, result) => {
    if (format === 'json') {
      stdout.write(JSON.stringify(envelope(command, result), null, 2) + '\n');
    } else {
      const diags = result.diagnostics || [];
      if (format === 'github') {
        for (const d of diags) stdout.write(formatGithub(d) + '\n');
      }
      if (result.raw && result.data) {
        const d = result.data;
        stdout.write(d.output != null ? JSON.stringify(d.output) + '\n' : d.text != null ? d.text : '');
      } else if (result.text && !(ctx.quiet && command === 'validate' && !diags.some(isError))) stdout.write(result.text);
      if (format !== 'github' && !ctx.quiet) {
        for (const d of diags) stderr.write(formatDiagnostic(d, c) + '\n');
      } else if (ctx.quiet) {
        for (const d of diags.filter(isError)) stderr.write(formatDiagnostic(d, c) + '\n');
      }
      if (!ctx.quiet && result.next && result.next.length && stderr.isTTY && !diags.some(isError)) {
        stderr.write(c.dim(`next: ${result.next[0]}`) + '\n');
      }
    }
    return exitCode(result);
  };

  const fail = (command, e) => {
    if (e instanceof PromptelError) {
      const code = e.diagnostics.find(isError)?.code || e.diagnostics[0]?.code;
      return emit(command, { data: e.data ?? null, diagnostics: e.diagnostics, exit: e.exitCode, next: e.next || (code ? [`promptel explain ${code}`] : []) });
    }
    const d = diag('PT000', `internal error: ${e && e.message ? e.message : String(e)}`);
    if (env.PROMPTEL_DEBUG && e && e.stack) stderr.write(e.stack + '\n');
    return emit(command, { data: null, diagnostics: [d], exit: EXIT.INVALID });
  };

  const legacy = detectLegacy(argv);
  if (legacy) return emit(commandName, { data: null, diagnostics: [legacy], exit: EXIT.USAGE });

  let result = null;
  let ran = null;
  const program = new Command();
  const origAdd = Command.prototype.addHelpText;
  program.createCommand = (name) => {
    const cmd = new Command(name);
    cmd.addHelpText = function addHelpText(position, text) {
      if (position === 'after' && typeof text === 'string') helpAfter.set(this, (helpAfter.get(this) || '') + text);
      return origAdd.call(this, position, text);
    };
    return cmd;
  };
  const action = (name, fn) => async (...args) => {
    ran = name;
    const opts = args[args.length - 2] || {};
    // --json wins over --format github, so stdout stays one parseable envelope.
    if (opts.format === 'github' && !json) format = 'github';
    if (opts.quiet) ctx.quiet = true;
    result = await fn(...args.slice(0, -1), ctx);
  };

  let helpErr = '';
  program
    .name('promptel')
    .description('Write a prompt once as a typed .prompt file: validate it, run it on any model, and ship it as a Claude Agent Skill or MCP prompt.')
    .version(VERSION, '-V, --version')
    .option('--json', 'print one JSON envelope on stdout (also accepted after the command)')
    .exitOverride()
    .configureOutput({
      getOutHelpWidth: () => 80,
      getErrHelpWidth: () => 80,
      writeOut: (s) => {
        if (!json) stdout.write(s);
      },
      writeErr: (s) => {
        helpErr += s;
      },
      outputError: (s) => {
        helpErr += s;
      },
    })
    .showSuggestionAfterError(true)
    .addHelpText('after', WORKFLOW);

  const common = (cmd) =>
    cmd
      .option('--json', 'print one JSON envelope on stdout (recommended for agents and scripts)')
      .option('-q, --quiet', 'only print errors')
      .option('--no-color', 'disable color');

  common(program.command('validate').argument('[paths...]', 'prompt files or directories (default: .)'))
    .description('check prompt files for syntax, type and reference errors (no network)')
    .addOption(new Option('--format <format>', 'output format').choices(['text', 'json', 'github']))
    .option('--strict', 'treat warnings as errors')
    .addHelpText('after', examples('promptel validate . --json', 'promptel validate prompts/support.prompt', 'promptel validate prompts --format github    # GitHub Actions annotations'))
    .action(action('validate', (paths, opts, io) => C.cmdValidate(paths, opts, io)));

  PARAM_OPTS(common(program.command('render').argument('<file>', 'prompt file')))
    .description('show the provider-neutral request (system, user text, settings, output schema) with params filled in; no network. For the exact HTTP body use run --dry-run')
    .option('--text', 'print only the user message text')
    .addHelpText('after', examples(
      'promptel render ticket.prompt --set ticket="Login fails" --json',
      'promptel render ticket.prompt --params @params.json --text > prompt.txt',
      'cat ticket.txt | promptel render ticket.prompt --stdin-param ticket',
    ))
    .action(action('render', (file, opts, io) => C.cmdRender(file, opts, io)));

  PARAM_OPTS(common(program.command('run').argument('<file>', 'prompt file')))
    .description('render the prompt, call a model, and check the answer against the output section')
    .option('-m, --model <model>', 'provider/model, e.g. anthropic/claude-sonnet-5-5, openai/gpt-5-mini, mock')
    .option('--provider <name>', 'provider: anthropic, openai, groq, openrouter, mistral, deepseek, gemini, ollama, openai-compatible, mock')
    .option('--base-url <url>', 'API base URL (for ollama, openai-compatible, or a proxy)')
    .option('--dry-run', 'show the request (host, body) without sending it')
    .option('--raw', 'print only the answer (the text, or the JSON output)')
    .option('--mock-response <text>', 'with --model mock: answer with this text (or @file)')
    .addHelpText('after', examples(
      'promptel run ticket.prompt --set ticket="Login fails" --model mock --json     # offline, no key',
      'ANTHROPIC_API_KEY=... promptel run ticket.prompt --set ticket="Login fails" --model anthropic/claude-sonnet-5-5 --json',
      'promptel run ticket.prompt --set ticket=x --model openai/gpt-5-mini --dry-run --json',
      'promptel run extract.prompt.yml --stdin-param text --raw < invoice.txt',
    ))
    .action(action('run', (file, opts, io) => C.cmdRun(file, opts, io)));

  common(program.command('convert').argument('<file>', 'prompt file'))
    .description('convert between the .prompt and YAML formats (lossless), or check canonical formatting')
    .addOption(new Option('--to <format>', 'target format (default: the other one)').choices(['prompt', 'yaml']))
    .option('-o, --output <path>', 'write to this file instead of stdout')
    .option('--force', 'overwrite the output file')
    .option('--check', 'exit 1 if the file is not in canonical form (like a formatter check)')
    .addHelpText('after', examples(
      'promptel convert ticket.prompt --to yaml -o ticket.prompt.yml',
      'promptel convert ticket.prompt.yml --to prompt',
      'promptel convert ticket.prompt --check',
    ))
    .action(action('convert', (file, opts, io) => C.cmdConvert(file, opts, io)));

  common(program.command('compile').argument('<file>', 'prompt file'))
    .description('compile to a Claude Agent Skill (SKILL.md), an MCP prompt, or JSON')
    .addOption(new Option('-t, --target <target>', 'what to produce').choices(['skill', 'mcp', 'json']).default('skill'))
    .option('-o, --output <dir>', 'output directory (default: ./skills for skill, . otherwise)')
    .option('--force', 'overwrite files not generated by promptel')
    .option('--stdout', 'print the result instead of writing files')
    .addOption(new Option('--pruf <mode>', 'also check the skill with pruf').choices(['auto', 'off', 'npx']).default('auto'))
    .addHelpText('after', examples(
      'promptel compile ticket.prompt --target skill --json        # writes skills/<slug>/SKILL.md',
      'promptel compile ticket.prompt --target skill -o .claude/skills',
      'promptel compile ticket.prompt --target mcp --stdout',
    ))
    .action(action('compile', (file, opts, io) => C.cmdCompile(file, opts, io)));

  common(program.command('init').argument('[name]', 'prompt name, e.g. TicketSummary', 'MyPrompt'))
    .description('create a new prompt file from a template (never overwrites without --force)')
    .addOption(new Option('--format <format>', 'file format').choices(['prompt', 'yaml']).default('prompt'))
    .option('-o, --output <path>', 'file to create (default: <kebab-name>.prompt)')
    .option('--stdout', 'print the template instead of writing a file')
    .option('--force', 'overwrite an existing file')
    .addHelpText('after', examples('promptel init TicketSummary', 'promptel init InvoiceExtractor --format yaml'))
    .action(action('init', (name, opts, io) => C.cmdInit(name, opts, io)));

  common(program.command('setup'))
    .description('install the promptel Agent Skill so Claude Code knows how to use promptel')
    .option('--user', 'install to ~/.claude/skills instead of ./.claude/skills')
    .option('--dir <dir>', 'install into <dir>/promptel/SKILL.md')
    .option('--agents-md', 'also add a short promptel section to AGENTS.md')
    .option('--force', 'overwrite a modified copy')
    .addHelpText('after', examples('promptel setup', 'promptel setup --user', 'promptel setup --agents-md'))
    .action(action('setup', (opts, io) => C.cmdSetup(opts, io)));

  program.command('mcp')
    .description('run an MCP server on stdio: tools for validate/render/run/convert/compile, and every prompt file as an MCP prompt')
    .option('--dir <dir>', 'directory the server may read and write (default: current directory)')
    .option('--allow-live', 'let the run tool call real models (it uses the mock model otherwise)')
    .addHelpText('after', examples(
      'promptel mcp --dir prompts',
      'claude mcp add promptel -- npx -y @agentskillspro/promptel mcp',
      'codex mcp add promptel -- npx -y @agentskillspro/promptel mcp',
    ))
    .action(async (opts) => {
      ran = 'mcp';
      if (json) {
        result = {
          data: null,
          diagnostics: [diag('PT002', '`promptel mcp` speaks the MCP protocol on stdio and has no --json output', {
            hint: 'run it from an MCP client, e.g. claude mcp add promptel -- npx -y @agentskillspro/promptel mcp',
          })],
          exit: EXIT.USAGE,
        };
        return;
      }
      const { startStdioServer } = await import('../mcp/server.js');
      await startStdioServer({ dir: opts.dir || ctx.cwd, env, cwd: ctx.cwd, allowLive: !!opts.allowLive });
      result = { keepAlive: true };
    });

  common(program.command('share').argument('<file>', 'prompt file'))
    .description('upload a prompt to AgentSkillsPro and get a link that renders it (needs ASP_API_KEY)')
    .option('--dry-run', 'print what would be uploaded without uploading')
    .addHelpText('after', examples('promptel share ticket.prompt --json', 'promptel share ticket.prompt --dry-run --json'))
    .action(action('share', async (file, opts, io) => (await import('../cloud/commands.js')).cmdShare(file, opts, io)));

  common(program.command('publish').argument('<file>', 'prompt file'))
    .description('compile to a skill and list it on the AgentSkillsPro marketplace (needs ASP_API_KEY)')
    .option('--dry-run', 'show the listing and bundle without uploading')
    .option('--private', 'private listing (Enterprise)')
    .option('--skill-version <version>', 'listing version (default: meta.version or 1.0.0)')
    .option('--price-cents <n>', 'price in cents (default 0, free)')
    .option('--category <category>', 'marketplace category', 'general')
    .addHelpText('after', examples('promptel publish ticket.prompt --dry-run --json', 'promptel publish ticket.prompt --json'))
    .action(action('publish', async (file, opts, io) => (await import('../cloud/commands.js')).cmdPublish(file, opts, io)));

  common(program.command('login'))
    .description('sign in to AgentSkillsPro (for share, shares and publish); the login is shared with asp, serum and skillsdbg')
    .option('--no-wait', 'print the sign-in link and code, and return at once (finish with --resume)')
    .option('--resume', 'wait for a sign-in started with --no-wait')
    .option('--timeout <seconds>', 'stop waiting after this long (the sign-in can still be resumed)')
    .option('--key-stdin', 'store an API key read from stdin instead (for CI); it is checked first')
    .addHelpText('after', examples(
      'promptel login',
      'promptel login --no-wait --json        # agents: show the link to the user, then:',
      'promptel login --resume --json',
      'printf %s "$ASP_KEY" | promptel login --key-stdin',
    ))
    .action(action('login', async (opts, io) => (await import('../cloud/auth.js')).cmdLogin(opts, io)));

  common(program.command('whoami'))
    .description('show which AgentSkillsPro workspace you are signed in to')
    .addHelpText('after', examples('promptel whoami', 'promptel whoami --json'))
    .action(action('whoami', async (opts, io) => (await import('../cloud/auth.js')).cmdWhoami(opts, io)));

  common(program.command('logout'))
    .description('forget the stored AgentSkillsPro login for this server (shared with asp, serum and skillsdbg)')
    .option('--revoke', 'also revoke the key on the server first')
    .option('--all', 'forget the logins for every server in the config')
    .addHelpText('after', examples('promptel logout', 'promptel logout --revoke'))
    .action(action('logout', async (opts, io) => (await import('../cloud/auth.js')).cmdLogout(opts, io)));

  common(program.command('shares'))
    .description('list the prompts you have shared, or delete one')
    .option('--delete <id>', 'delete this share so its link stops working')
    .addHelpText('after', examples('promptel shares --json', 'promptel shares --delete pts_...'))
    .action(action('shares', async (opts, io) => (await import('../cloud/auth.js')).cmdShares(opts, io)));

  common(program.command('guide'))
    .description('print the full reference for agents: language, commands, JSON output, error codes')
    .addHelpText('after', examples('promptel guide', 'promptel guide | less'))
    .action(action('guide', () => C.cmdGuide()));

  common(program.command('explain').argument('[code]', 'an error code such as PT203'))
    .description('explain an error code: cause and fix')
    .option('--all', 'list every code')
    .addHelpText('after', examples('promptel explain PT203', 'promptel explain --all --json'))
    .action(action('explain', (code, opts) => C.cmdExplain(code, opts)));

  common(program.command('schema').argument('<what>', 'ast | envelope | params | output').argument('[file]', 'prompt file (for params and output)'))
    .description('print a JSON Schema: the AST, the --json envelope, or a prompt\'s params/output')
    .addHelpText('after', examples('promptel schema envelope', 'promptel schema params ticket.prompt --json', 'promptel schema output invoice.prompt.yml'))
    .action(action('schema', (what, file, opts, io) => C.cmdSchema(what, file, opts, io)));

  common(program.command('doctor'))
    .description('show which providers have keys, default models, pruf and AgentSkillsPro status')
    .addHelpText('after', examples('promptel doctor', 'promptel doctor --json'))
    .action(action('doctor', (opts, io) => C.cmdDoctor(opts, io)));

  try {
    if (argv.length === 0 || (argv.length === 1 && json && argv[0] === '--json')) {
      if (json) {
        return emit('promptel', {
          data: {
            description: program.description(),
            commands: program.commands.map((cmd) => ({ name: cmd.name(), description: cmd.description() })),
            workflow: WORKFLOW.trim(),
          },
          diagnostics: [],
          next: ['promptel guide', 'promptel init MyPrompt --json'],
        });
      }
      stdout.write(program.helpInformation() + WORKFLOW);
      return EXIT.OK;
    }
    await program.parseAsync(argv, { from: 'user' });
  } catch (e) {
    if (e instanceof CommanderError) {
      if (e.code === 'commander.helpDisplayed' || e.code === 'commander.version' || e.code === 'commander.help') {
        if (json) {
          return emit(commandName, { data: { help: e.code === 'commander.version' ? VERSION : helpText(program, argv) }, diagnostics: [] });
        }
        return EXIT.OK;
      }
      const msg = (e.message || helpErr).replace(/^error:\s*/, '').trim();
      const sub = program.commands.find((x) => x.name() === commandName);
      const d = diag('PT002', msg, { hint: `run \`promptel ${sub ? sub.name() + ' ' : ''}--help\` for usage and examples` });
      if (!json) {
        stderr.write(formatDiagnostic(d, c) + '\n');
        return EXIT.USAGE;
      }
      return emit(commandName, { data: null, diagnostics: [d], exit: EXIT.USAGE });
    }
    return fail(ran || commandName, e);
  }
  if (result && result.keepAlive) return null;
  if (!result) return EXIT.OK;
  commandName = ran || commandName;
  return emit(commandName, result);
}

function helpText(program, argv) {
  const sub = program.commands.find((x) => argv.includes(x.name()));
  if (sub) return sub.helpInformation() + (helpAfter.get(sub) || '');
  return program.helpInformation() + WORKFLOW;
}
