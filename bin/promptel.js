#!/usr/bin/env node
import { runCli } from '../src/cli/index.js';

const code = await runCli(process.argv.slice(2));
// null means a long-running command (the MCP server) owns the process.
if (code !== null) process.exitCode = code;
