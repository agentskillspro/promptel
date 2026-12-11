// Recognize 0.3-style invocations (promptel -f file -p provider -k key ...)
// and explain the exact 0.4 command instead of failing with "unknown option".

import { diag } from '../errors.js';
import { shq } from './output.js';

const COMMANDS = new Set(['validate', 'render', 'run', 'convert', 'compile', 'init', 'setup', 'mcp', 'share', 'shares', 'publish', 'login', 'logout', 'whoami', 'guide', 'explain', 'schema', 'doctor', 'help']);

export function detectLegacy(argv) {
  const first = argv.find((a) => !a.startsWith('-'));
  const hasLegacyFlag = argv.some((a) => ['-f', '--file', '-k', '--api-key', '--convert'].includes(a) || a.startsWith('--file=') || a.startsWith('--convert=') || a.startsWith('--api-key='));
  if (!hasLegacyFlag) return null;
  if (first && COMMANDS.has(first) && !argv.includes('-f') && !argv.includes('--file')) {
    if (argv.includes('-k') || argv.includes('--api-key')) {
      return diag('PT002', '-k/--api-key was removed: keys on the command line end up in shell history', {
        hint: 'set ANTHROPIC_API_KEY, OPENAI_API_KEY or GROQ_API_KEY in the environment instead',
      });
    }
    return null;
  }
  const get = (short, long) => {
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === short || argv[i] === long) return argv[i + 1];
      if (long && argv[i].startsWith(`${long}=`)) return argv[i].slice(long.length + 1);
    }
    return null;
  };
  const file = get('-f', '--file') || '<file>';
  const convert = get(null, '--convert');
  const provider = get('-p', '--provider');
  const params = get(null, '--params');
  const out = get('-o', '--output');
  let cmd;
  if (convert) {
    const to = convert === 'yml' ? 'yaml' : ['yaml', 'prompt'].includes(convert) ? convert : 'yaml';
    cmd = `promptel convert ${shq(file)} --to ${to}${out ? ` -o ${shq(out)}` : ''}`;
  } else {
    const known = ['anthropic', 'openai', 'groq', 'claude'];
    const prov = provider === 'claude' ? 'anthropic' : known.includes(provider) ? provider : null;
    cmd = `promptel run ${shq(file)}${prov ? ` --provider ${prov}` : ''}${params ? ` --params ${shq(params)}` : ''}`;
  }
  const keyVar = { openai: 'OPENAI_API_KEY', groq: 'GROQ_API_KEY' }[provider] || 'ANTHROPIC_API_KEY';
  const keyNote = argv.includes('-k') || argv.includes('--api-key') ? `, and put the API key in the ${keyVar} environment variable` : '';
  return diag('PT002', 'this is the 0.3 command-line syntax, which changed in 0.4', { hint: `use: ${cmd}${keyNote}` });
}
