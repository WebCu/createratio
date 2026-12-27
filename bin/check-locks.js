'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { BROWSERS } = require('../extension/build.js');

const PERMISSION_FIELDS = ['permissions', 'optional_permissions', 'host_permissions', 'optional_host_permissions'];
const LOCK_FILE = path.join(__dirname, 'extension-locks.json');

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function validatePermissionAllowlist(label, allowlist) {
  if (!isPlainObject(allowlist)) throw new Error(`Invalid lock config: ${label} must be an object`);
  for (const field of PERMISSION_FIELDS) {
    if (!isStringArray(allowlist[field])) {
      throw new Error(`Invalid lock config: ${label}.${field} must be an array of strings`);
    }
  }
}

function validateLocks(locks) {
  if (!isPlainObject(locks)) throw new Error('Invalid lock config: root must be an object');
  if (!isPlainObject(locks.manifestPermissions)) {
    throw new Error('Invalid lock config: manifestPermissions must be an object');
  }
  validatePermissionAllowlist('manifestPermissions.source', locks.manifestPermissions.source);
  validatePermissionAllowlist('manifestPermissions.built', locks.manifestPermissions.built);
  if (!isPlainObject(locks.bundleBudgets)) {
    throw new Error('Invalid lock config: bundleBudgets must be an object');
  }
  if (!isPositiveInteger(locks.bundleBudgets.totalBytes)) {
    throw new Error('Invalid lock config: bundleBudgets.totalBytes must be a positive integer');
  }
  if (!isPlainObject(locks.bundleBudgets.files) || !Object.keys(locks.bundleBudgets.files).length) {
    throw new Error('Invalid lock config: bundleBudgets.files must be a nonempty object');
  }
  for (const [file, limit] of Object.entries(locks.bundleBudgets.files)) {
    if (file.includes('\\') || file.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
      throw new Error(`Invalid lock config: invalid budget file path "${file}"`);
    }
    if (!isPositiveInteger(limit)) {
      throw new Error(`Invalid lock config: bundleBudgets.files["${file}"] must be a positive integer`);
    }
  }
  return locks;
}

function loadLocks(filePath = LOCK_FILE) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return validateLocks(parsed);
}

function readJsonFile(filePath, label) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return { error: `${label}: unreadable manifest (${error.message})` };
  }
  try {
    const manifest = JSON.parse(raw);
    if (!isPlainObject(manifest)) return { error: `${label}: manifest root must be a JSON object` };
    return { manifest };
  } catch (error) {
    return { error: `${label}: invalid JSON (${error.message})` };
  }
}

function checkManifestPermissions(label, manifest, allowlist) {
  const problems = [];
  if (!isPlainObject(manifest)) {
    return [`${label}: manifest root must be a JSON object`];
  }
  for (const field of PERMISSION_FIELDS) {
    const entries = manifest[field];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      problems.push(`${label}: "${field}" must be an array`);
      continue;
    }
    const nonStrings = entries.filter(entry => typeof entry !== 'string');
    if (nonStrings.length) {
      problems.push(`${label}: "${field}" contains non-string entries`);
      continue;
    }
    const allowed = new Set(allowlist[field]);
    const unexpected = [...new Set(entries.filter(entry => !allowed.has(entry)))];
    if (unexpected.length) {
      problems.push(
        `${label}: unexpected ${field} [${unexpected.join(', ')}] (update bin/extension-locks.json after security review)`
      );
    }
  }
  return problems;
}

function collectBundleFiles(directory, prefix = '') {
  const files = new Map();
  const problems = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = collectBundleFiles(fullPath, relative);
      for (const [key, size] of nested.files) files.set(key, size);
      problems.push(...nested.problems);
    } else if (entry.isFile()) {
      files.set(relative, fs.statSync(fullPath).size);
    } else {
      problems.push(`unexpected non-regular file "${relative}"`);
    }
  }
  return { files, problems };
}

function checkBundleSizes(browser, bundleDirectory, budgets) {
  const problems = [];
  let stat;
  try {
    stat = fs.lstatSync(bundleDirectory);
  } catch (error) {
    return [
      `${browser}: missing built bundle at ${bundleDirectory} (run pnpm build first: ${error.code || error.message})`
    ];
  }
  if (!stat.isDirectory()) {
    return [`${browser}: built bundle path is not a regular directory: ${bundleDirectory}`];
  }
  const { files, problems: walkProblems } = collectBundleFiles(bundleDirectory);
  for (const problem of walkProblems) problems.push(`${browser}: ${problem}`);
  let totalBytes = 0;
  for (const [file, size] of files) {
    totalBytes += size;
    if (!Object.hasOwn(budgets.files, file)) {
      problems.push(
        `${browser}: unbudgeted bundle file "${file}" (${size} B) — add an explicit per-file budget in bin/extension-locks.json`
      );
      continue;
    }
    const limit = budgets.files[file];
    if (size > limit) {
      problems.push(
        `${browser}: "${file}" is ${size} B, exceeding budget of ${limit} B (+${size - limit} B) — reduce size or update bin/extension-locks.json`
      );
    }
  }
  for (const file of Object.keys(budgets.files).sort()) {
    if (!files.has(file)) {
      problems.push(
        `${browser}: budgeted file "${file}" is missing from built bundle — fix the build or remove stale entry from bin/extension-locks.json`
      );
    }
  }
  if (totalBytes > budgets.totalBytes) {
    problems.push(
      `${browser}: total bundle size is ${totalBytes} B, exceeding budget of ${budgets.totalBytes} B (+${totalBytes - budgets.totalBytes} B)`
    );
  }
  return problems;
}

function checkLocks({ root = path.resolve(__dirname, '..'), locks = loadLocks(), browsers = BROWSERS } = {}) {
  validateLocks(locks);
  const problems = [];
  const sourceLabel = 'extension/src/manifest.json';
  const sourceManifest = readJsonFile(path.join(root, sourceLabel), sourceLabel);
  if (sourceManifest.error) {
    problems.push(sourceManifest.error);
  } else {
    problems.push(...checkManifestPermissions(sourceLabel, sourceManifest.manifest, locks.manifestPermissions.source));
  }
  for (const browser of browsers) {
    const builtDirectory = path.join(root, 'dist', browser);
    const builtLabel = `dist/${browser}/manifest.json`;
    const builtManifest = readJsonFile(path.join(builtDirectory, 'manifest.json'), builtLabel);
    if (builtManifest.error) {
      problems.push(builtManifest.error);
    } else {
      problems.push(...checkManifestPermissions(builtLabel, builtManifest.manifest, locks.manifestPermissions.built));
    }
    problems.push(...checkBundleSizes(browser, builtDirectory, locks.bundleBudgets));
  }
  return problems;
}

function parseArgs(argv) {
  let root = path.resolve(__dirname, '..');
  let locksPath = LOCK_FILE;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--root' && index + 1 < argv.length) {
      root = path.resolve(argv[++index]);
    } else if (arg === '--locks' && index + 1 < argv.length) {
      locksPath = path.resolve(argv[++index]);
    } else {
      throw new Error('Usage: node bin/check-locks.js [--root <dir>] [--locks <file>]');
    }
  }
  return { root, locksPath };
}

if (require.main === module) {
  try {
    const { root, locksPath } = parseArgs(process.argv.slice(2));
    const locks = loadLocks(locksPath);
    const problems = checkLocks({ root, locks, browsers: BROWSERS });
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exitCode = 1;
    } else {
      console.log(
        `Manifest permission allowlist and bundle size checks passed for source and ${BROWSERS.join(', ')} bundles.`
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  PERMISSION_FIELDS,
  LOCK_FILE,
  validateLocks,
  loadLocks,
  checkManifestPermissions,
  checkBundleSizes,
  checkLocks,
  parseArgs
};
