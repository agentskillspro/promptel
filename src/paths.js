// The package root: the directory holding package.json, src/guide.md and
// skill/. Resolved from this file so it is right both in the source tree
// (src/paths.js) and in the standalone bundle (lib/promptel.mjs), which are
// each one level below the root.
export const ROOT = new URL('../', import.meta.url);

export function packageFile(rel) {
  return new URL(rel, ROOT);
}
