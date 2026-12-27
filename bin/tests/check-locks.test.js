'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const {
  validateLocks,
  loadLocks,
  checkManifestPermissions,
  checkBundleSizes,
  checkLocks,
  parseArgs
} = require('../check-locks.js');

const SCRIPT = path.resolve(__dirname, '../check-locks.js');

function fixtureLocks() {
  return {
    manifestPermissions: {
      source: {
        permissions: ['storage', 'alarms'],
        optional_permissions: ['tabs'],
        host_permissions: [],
        optional_host_permissions: []
      },
      built: {
        permissions: ['storage', 'alarms'],
        optional_permissions: ['tabs'],
        host_permissions: ['https://*.example.com/*'],
        optional_host_permissions: []
      }
    },
    bundleBudgets: {
      totalBytes: 200,
      files: {
        'manifest.json': 120,
        'content.js': 50,
        'icons/icon16.png': 40
      }
    }
  };
}

function createFixtureRoot(t, locks = fixtureLocks()) {
  const root = mkdtempSync(path.join(tmpdir(), 'createratio-locks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'extension/src'), { recursive: true });
  writeFileSync(
    path.join(root, 'extension/src/manifest.json'),
    JSON.stringify({
      permissions: ['storage', 'alarms'],
      optional_permissions: ['tabs'],
      host_permissions: []
    })
  );
  for (const browser of ['chrome', 'edge', 'firefox']) {
    const dir = path.join(root, 'dist', browser);
    mkdirSync(path.join(dir, 'icons'), { recursive: true });
    writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        permissions: ['storage'],
        optional_permissions: ['tabs'],
        host_permissions: ['https://*.example.com/*']
      })
    );
    writeFileSync(path.join(dir, 'content.js'), 'console.log(1);');
    writeFileSync(path.join(dir, 'icons/icon16.png'), 'png');
  }
  const locksPath = path.join(root, 'locks.json');
  writeFileSync(locksPath, JSON.stringify(locks));
  return { root, locksPath, locks };
}

test('manifest permission allowlist accepts allowlisted and reduced permissions', () => {
  const allowlist = fixtureLocks().manifestPermissions.built;
  assert.deepEqual(
    checkManifestPermissions(
      'dist/chrome/manifest.json',
      {
        permissions: ['storage'],
        optional_permissions: [],
        host_permissions: ['https://*.example.com/*']
      },
      allowlist
    ),
    []
  );
  assert.deepEqual(checkManifestPermissions('dist/chrome/manifest.json', {}, allowlist), []);
});

test('manifest permission allowlist rejects unexpected permissions, optional_permissions, host_permissions, and optional_host_permissions', () => {
  const allowlist = fixtureLocks().manifestPermissions.built;
  const problems = checkManifestPermissions(
    'dist/firefox/manifest.json',
    {
      permissions: ['storage', 'cookies', 'webRequest', 'cookies'],
      optional_permissions: ['tabs', 'history'],
      host_permissions: ['https://*.example.com/*', '<all_urls>'],
      optional_host_permissions: ['https://*/*']
    },
    allowlist
  );
  assert.equal(problems.length, 4);
  assert.match(problems[0], /dist\/firefox\/manifest\.json: unexpected permissions \[cookies, webRequest\]/);
  assert.match(problems[1], /dist\/firefox\/manifest\.json: unexpected optional_permissions \[history\]/);
  assert.match(problems[2], /dist\/firefox\/manifest\.json: unexpected host_permissions \[<all_urls>\]/);
  assert.match(problems[3], /dist\/firefox\/manifest\.json: unexpected optional_host_permissions \[https:\/\/\*\/\*\]/);
});

test('manifest permission allowlist rejects non-array and non-string permission fields', () => {
  const allowlist = fixtureLocks().manifestPermissions.source;
  const problems = checkManifestPermissions(
    'extension/src/manifest.json',
    {
      permissions: 'storage',
      optional_permissions: ['tabs', 42],
      host_permissions: null
    },
    allowlist
  );
  assert.deepEqual(problems, [
    'extension/src/manifest.json: "permissions" must be an array',
    'extension/src/manifest.json: "optional_permissions" contains non-string entries',
    'extension/src/manifest.json: "host_permissions" must be an array'
  ]);
});

test('bundle size check rejects files exceeding per-file budgets, unbudgeted files, missing files, and total budget overflow', t => {
  const { root, locks } = createFixtureRoot(t);
  const chromeDir = path.join(root, 'dist/chrome');
  assert.deepEqual(checkBundleSizes('chrome', chromeDir, locks.bundleBudgets), []);

  writeFileSync(path.join(chromeDir, 'content.js'), 'x'.repeat(65));
  writeFileSync(path.join(chromeDir, 'extra.js'), 'extra');
  rmSync(path.join(chromeDir, 'icons/icon16.png'));

  const problems = checkBundleSizes('chrome', chromeDir, {
    totalBytes: 100,
    files: locks.bundleBudgets.files
  });
  assert.equal(problems.length, 4);
  assert.match(problems[0], /chrome: "content\.js" is 65 B, exceeding budget of 50 B \(\+15 B\)/);
  assert.match(problems[1], /chrome: unbudgeted bundle file "extra\.js" \(5 B\)/);
  assert.match(problems[2], /chrome: budgeted file "icons\/icon16\.png" is missing from built bundle/);
  assert.match(problems[3], /chrome: total bundle size is \d+ B, exceeding budget of 100 B/);
});

test('bundle size check reports missing bundle directories and non-regular files', t => {
  const { root, locks } = createFixtureRoot(t);
  const missing = checkBundleSizes('chrome', path.join(root, 'dist/missing'), locks.bundleBudgets);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /chrome: missing built bundle/);

  const edgeDir = path.join(root, 'dist/edge');
  symlinkSync(path.join(edgeDir, 'content.js'), path.join(edgeDir, 'link.js'));
  const symlinkProblems = checkBundleSizes('edge', edgeDir, locks.bundleBudgets);
  assert.equal(symlinkProblems.length, 1);
  assert.match(symlinkProblems[0], /edge: unexpected non-regular file "link\.js"/);

  const symlinkRoot = path.join(root, 'dist/symlink-browser');
  symlinkSync(path.join(root, 'dist/chrome'), symlinkRoot);
  const rootSymlinkProblems = checkBundleSizes('symlink-browser', symlinkRoot, locks.bundleBudgets);
  assert.equal(rootSymlinkProblems.length, 1);
  assert.match(rootSymlinkProblems[0], /symlink-browser: built bundle path is not a regular directory/);
});

test('checkLocks inspects source manifest and every browser built manifest and bundle', t => {
  const { root, locks } = createFixtureRoot(t);
  assert.deepEqual(checkLocks({ root, locks, browsers: ['chrome', 'edge', 'firefox'] }), []);

  writeFileSync(
    path.join(root, 'extension/src/manifest.json'),
    JSON.stringify({
      permissions: ['storage'],
      optional_permissions: [],
      host_permissions: ['https://*.example.com/*']
    })
  );
  writeFileSync(
    path.join(root, 'dist/firefox/manifest.json'),
    JSON.stringify({
      permissions: ['storage', 'webNavigation'],
      optional_permissions: [],
      host_permissions: ['https://*.example.com/*']
    })
  );
  writeFileSync(path.join(root, 'dist/chrome/content.js'), 'a'.repeat(55));

  const problems = checkLocks({ root, locks, browsers: ['chrome', 'edge', 'firefox'] });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /extension\/src\/manifest\.json: unexpected host_permissions/);
  assert.match(problems[1], /chrome: "content\.js" is 55 B, exceeding budget of 50 B/);
  assert.match(problems[2], /dist\/firefox\/manifest\.json: unexpected permissions \[webNavigation\]/);
});

test('lock configuration validation rejects malformed policies', () => {
  assert.throws(() => validateLocks(null), /root must be an object/);
  assert.throws(() => validateLocks({ manifestPermissions: {} }), /manifestPermissions\.source/);
  const badBudget = fixtureLocks();
  badBudget.bundleBudgets.files['../escape.js'] = 10;
  assert.throws(() => validateLocks(badBudget), /invalid budget file path/);
  const zeroBudget = fixtureLocks();
  zeroBudget.bundleBudgets.files['content.js'] = 0;
  assert.throws(() => validateLocks(zeroBudget), /must be a positive integer/);
});

test('parseArgs rejects unknown arguments and missing option values', () => {
  assert.throws(() => parseArgs(['--unknown']), /Usage:/);
  assert.throws(() => parseArgs(['--root']), /Usage:/);
  assert.throws(() => parseArgs(['--locks']), /Usage:/);
});

test('CLI exits non-zero on violations and zero after fixing them', t => {
  const { root, locksPath } = createFixtureRoot(t);
  writeFileSync(
    path.join(root, 'dist/chrome/manifest.json'),
    JSON.stringify({
      permissions: ['storage', 'downloads'],
      optional_permissions: [],
      host_permissions: ['https://*.example.com/*']
    })
  );
  const failed = spawnSync(process.execPath, [SCRIPT, '--root', root, '--locks', locksPath], {
    encoding: 'utf8',
    timeout: 5000
  });
  assert.ifError(failed.error);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /dist\/chrome\/manifest\.json: unexpected permissions \[downloads\]/);

  writeFileSync(
    path.join(root, 'dist/chrome/manifest.json'),
    JSON.stringify({
      permissions: ['storage'],
      optional_permissions: [],
      host_permissions: ['https://*.example.com/*']
    })
  );
  const passed = spawnSync(process.execPath, [SCRIPT, '--root', root, '--locks', locksPath], {
    encoding: 'utf8',
    timeout: 5000
  });
  assert.ifError(passed.error);
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /Manifest permission allowlist and bundle size checks passed/);
});

test('committed bin/extension-locks.json is valid', () => {
  const locks = loadLocks();
  assert.deepEqual(locks.manifestPermissions.source.host_permissions, []);
  assert.ok(locks.manifestPermissions.built.host_permissions.length > 0);
  assert.ok(locks.bundleBudgets.totalBytes > 0);
  assert.ok(Object.keys(locks.bundleBudgets.files).length > 0);
});
