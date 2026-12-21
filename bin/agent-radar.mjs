#!/usr/bin/env node
/**
 * Launcher. Exists only to turn one specific first-run failure into a sentence
 * a user can act on.
 *
 * The CLI reads local SQLite session stores through `node:sqlite`, which first
 * appeared in Node 22.13 (22.5 shipped it behind a flag; 22.12 and earlier do
 * not have it at all). Below that version, importing the real CLI dies with
 *
 *   Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite
 *
 * and nothing else. A first-time user sees a stack trace that names neither the
 * product nor the fix, so the reasonable response is to uninstall. The check
 * has to live in a separate file with no static imports: ESM hoists imports, so
 * a version guard inside the CLI itself would never run before the crash.
 */

const MIN = [22, 13, 0];

function tooOld() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major < MIN[0] || (major === MIN[0] && minor < MIN[1]);
}

if (tooOld()) {
  const need = `Node ${MIN[0]}.${MIN[1]} or newer`;
  console.error(
    [
      ``,
      `Agent Usage Radar needs ${need} — this is Node ${process.versions.node}.`,
      ``,
      `Why: it reads local SQLite usage databases through the built-in node:sqlite`,
      `module, which does not exist before ${MIN[0]}.${MIN[1]}. This is not a bug in your setup.`,
      ``,
      `Fix (pick one):`,
      `  • nvm   : nvm install 22 && nvm use 22`,
      `  • brew  : brew install node@22 && brew link --overwrite node@22`,
      `  • manual: https://nodejs.org/en/download`,
      ``,
      `Then re-run: npx agent-usage-radar scan`,
      ``,
    ].join('\n'),
  );
  process.exit(1);
}

await import('./main.mjs');
