# Promptel editor support

The [TextMate grammar](textmate/promptel.tmLanguage.json) has scope `source.promptel` and highlights `.prompt` source. The grammar is lexical, not a parser or language server: use `promptel validate` for diagnostics.

## VS Code

This directory is a minimal local VS Code extension. It is not published to the Marketplace.

- From the repository root, run `code --extensionDevelopmentPath="$(pwd)/editors"` (macOS/Linux), or `code --extensionDevelopmentPath="$PWD/editors"` (PowerShell). A new Extension Development Host opens with the grammar enabled.
- To install it for normal use, copy the `editors/` directory to your VS Code extensions directory as `agentskillspro.promptel-editors-0.0.1` (`~/.vscode/extensions/` on macOS/Linux, `%USERPROFILE%\.vscode\extensions\` on Windows), then restart VS Code.
- Open `examples/support_ticket.prompt`. The language mode should be Promptel. To inspect the exact scopes, use **Developer: Inspect Editor Tokens and Scopes** from the command palette. The [snapshot](textmate/snapshots/support_ticket.prompt.snap) records the expected tokens and scopes.
- `.prompt.yml` files use VS Code's existing YAML language mode.

Other editors or documentation highlighters that accept TextMate JSON grammars can load `textmate/promptel.tmLanguage.json` directly. No runtime npm dependency is required to use the grammar.

## Development

From the repository root, install dev dependencies (`npm ci`) and run `npm run test:grammar`. The test uses the VS Code TextMate/Oniguruma engine, snapshots every DSL (`*.prompt`) example, and exercises edge cases for escapes, comments and interpolation. YAML examples use existing YAML highlighting rather than the DSL grammar.

After an intentional grammar change, regenerate and review the snapshots with `UPDATE_GRAMMAR_SNAPSHOTS=1 npm run test:grammar` (PowerShell: `$env:UPDATE_GRAMMAR_SNAPSHOTS='1'; npm run test:grammar; Remove-Item Env:UPDATE_GRAMMAR_SNAPSHOTS`). Each snapshot records line/column, token text, and scopes.

The editor files and grammar-test dev dependencies are not included in the published promptel npm package.
