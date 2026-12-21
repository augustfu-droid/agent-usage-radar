import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const pkg = JSON.parse(read('package.json'));

// New installs reach the tool three ways: `npx agent-usage-radar`, the MCP
// snippet a user pastes into their client config, and the Gemini extension
// manifest. The last two pin an explicit version, so they do not follow the
// `latest` tag. When they fall behind a release, the user who copies the
// documented snippet installs the previous build — including builds that crash
// on their Node — while the page they came from advertises the fix. That is
// exactly what happened between 1.2.4 and 1.2.5.
//
// These assertions make the pin a release blocker instead of something noticed
// a version later.

const pinned = (text) => [...text.matchAll(/agent-usage-radar@(\d+\.\d+\.\d+)/g)].map((m) => m[1]);

test('no documented install pin is behind package.json', () => {
  for (const file of ['README.md', 'gemini-extension.json']) {
    for (const v of pinned(read(file))) {
      assert.equal(v, pkg.version, `${file} pins agent-usage-radar@${v}, package.json is ${pkg.version}`);
    }
  }
});

test('the MCP registry manifest tracks the published version', () => {
  const server = JSON.parse(read('server.json'));
  assert.equal(server.version, pkg.version, 'server.json version');
  for (const p of server.packages) {
    assert.equal(p.version, pkg.version, `server.json package ${p.identifier} version`);
  }
});

test('the release tarball link in the README is the current version', () => {
  // A stale tarball URL 404s, so the manual-install path silently breaks for
  // anyone who cannot use npx.
  const links = [...read('README.md').matchAll(/agent-usage-radar-(\d+\.\d+\.\d+)\.tgz/g)].map((m) => m[1]);
  for (const v of links) assert.equal(v, pkg.version, `README links a ${v} tarball`);
});

test('the README tarball link is version-pinned, not routed through /latest', () => {
  // GitHub resolves `releases/latest/download/<file>` against whichever release
  // is *currently* latest. A README that hardcodes the filename but goes through
  // /latest therefore asks the previous release for a tarball it does not have:
  // v1.2.7's link redirected to the v1.2.6 tag and returned 404, so the "if npx
  // fails, install from the Release" escape hatch had never worked.
  const urls = [...read('README.md').matchAll(/https:\/\/github\.com\/[^\s)]+\.tgz/g)].map((m) => m[0]);
  assert.ok(urls.length > 0, 'README must document a tarball install');
  for (const url of urls) {
    assert.doesNotMatch(url, /\/releases\/latest\/download\//, `${url} breaks on the next release`);
    assert.ok(url.includes(`/releases/download/v${pkg.version}/`), `${url} must pin v${pkg.version}`);
  }
});

test('the release workflow attaches the tarball the README links to', () => {
  // Nothing created the GitHub Release or its asset, so the documented URL
  // pointed at a page with no files on it.
  const workflow = read('.github/workflows/release.yml');
  assert.match(workflow, /gh release create|softprops\/action-gh-release/, 'the tag build must publish a Release');
  assert.match(workflow, /\.tgz/, 'the Release must carry the tarball asset');
});

test('package-lock.json reports the same version as package.json', () => {
  // npm writes both the root and the "" package entry. They sat at 1.2.4 while
  // package.json was already at 1.2.6, because nothing checked them — a lock
  // file that disagrees with the manifest makes `npm ci` and the release
  // metadata describe two different builds.
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version, 'package-lock.json root version');
  assert.equal(lock.packages?.['']?.version, pkg.version, 'package-lock.json "" package version');
});
