'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function runGit(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000
    }).trim();
  } catch (_) {
    return null;
  }
}

/**
 * Resolves the unified app version from root version.json (major/minor + fallback patch)
 * combined with the live Git commit count & short SHA so every pushed update automatically
 * increments the displayed version across both Android and the Web Bridge.
 */
function resolveAppVersion(repoRoot) {
  const root = repoRoot || path.resolve(__dirname, '..', '..');
  let base = { major: 1, minor: 0, patch: 0 };

  const versionJsonPath = path.join(root, 'version.json');
  try {
    if (fs.existsSync(versionJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
      if (Number.isInteger(parsed.major) && parsed.major >= 0) base.major = parsed.major;
      if (Number.isInteger(parsed.minor) && parsed.minor >= 0) base.minor = parsed.minor;
      if (Number.isInteger(parsed.patch) && parsed.patch >= 0) base.patch = parsed.patch;
    }
  } catch (_) {}

  let patch = base.patch;
  const isShallow = runGit(root, ['rev-parse', '--is-shallow-repository']);
  if (isShallow === 'false') {
    const countRaw = runGit(root, ['rev-list', '--count', 'HEAD']);
    const count = countRaw ? Number.parseInt(countRaw, 10) : NaN;
    if (Number.isInteger(count) && count > 0) {
      patch = count;
    }
  }

  const commit = runGit(root, ['rev-parse', '--short', 'HEAD']) || '';
  const version = `${base.major}.${base.minor}.${patch}`;
  const display = `v${version}`;

  return {
    major: base.major,
    minor: base.minor,
    patch,
    version,
    commit,
    display
  };
}

module.exports = { resolveAppVersion };
