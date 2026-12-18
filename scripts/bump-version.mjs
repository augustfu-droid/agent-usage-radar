#!/usr/bin/env node
/**
 * Bump every manifest that carries the published version.
 *
 * These seven files all name the package version, and a mismatch is not
 * cosmetic: the plugin manifests pin `agent-usage-radar@X.Y.Z` for npx, so a
 * stale one makes the plugin run the previous release while npm serves the new
 * one. Doing this by hand is how that happens.
 *
 * Usage: node scripts/bump-version.mjs 1.2.2
 */
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(target || '')) {
  console.error('Usage: node scripts/bump-version.mjs <x.y.z>');
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const jsonFiles = [
  'package.json',
  'package-lock.json',
  'server.json',
  'gemini-extension.json',
  '.mcp.json',
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
];
const textFiles = ['skills/agent-usage-radar/SKILL.md', 'README.md'];

const versionRe = /"version":\s*"\d+\.\d+\.\d+"/g;
const npxRe = /agent-usage-radar@\d+\.\d+\.\d+/g;

let changed = 0;
for (const rel of jsonFiles) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  const before = fs.readFileSync(file, 'utf8');
  // JSON manifests carry the version twice: as "version", and inside a pinned
  // npx spec like "agent-usage-radar@1.2.1". Only rewriting "version" leaves the
  // plugin pointing at the previous release.
  const after = before
    .replace(versionRe, `"version": "${target}"`)
    .replace(npxRe, `agent-usage-radar@${target}`);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed++;
    console.log(`bumped ${rel}`);
  }
}
for (const rel of textFiles) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  const before = fs.readFileSync(file, 'utf8');
  const after = before.replace(npxRe, `agent-usage-radar@${target}`);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed++;
    console.log(`bumped ${rel}`);
  }
}

// Fail loudly rather than silently shipping a tree where one manifest disagrees.
const stale = [];
for (const rel of [...jsonFiles, ...textFiles]) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  const body = fs.readFileSync(file, 'utf8');
  const versions = new Set([
    ...[...body.matchAll(/"version":\s*"(\d+\.\d+\.\d+)"/g)].map((m) => m[1]),
    ...[...body.matchAll(/agent-usage-radar@(\d+\.\d+\.\d+)/g)].map((m) => m[1]),
  ]);
  for (const v of versions) if (v !== target) stale.push(`${rel} -> ${v}`);
}
if (stale.length) {
  console.error(`\nStill pointing at another version:\n  ${stale.join('\n  ')}`);
  process.exit(1);
}
console.log(`\nAll manifests at ${target} (${changed} file(s) changed).`);
