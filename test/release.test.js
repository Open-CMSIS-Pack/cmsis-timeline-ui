// Copyright 2026 Arm Limited
// SPDX-License-Identifier: Apache-2.0

'use strict';

const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('release preparation updates the viewer and TPIP together', async (t) => {
  const root = path.join(__dirname, '..');
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-release-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const viewer = 'packages/viewer-ui/package.json';
  const manifests = [
    'package.json', 'package-lock.json',
    'extensions/analyzer-backends/package.json', 'extensions/sds-viewer/package.json',
  ];
  const copy = (file) => fs.cp(path.join(root, file), path.join(cwd, file));
  for (const file of [...manifests, viewer, 'scripts/prepare-release.js', 'scripts/tpip.js'])
    await copy(file);
  const read = (file) => fs.readFile(path.join(cwd, file), 'utf8');
  const prepare = () => execSync('npm run release:prepare -- 9.8.7-rc.1', {
    cwd, stdio: 'pipe', env: { ...process.env, npm_config_offline: 'true' },
  });

  // A checkout without installed dependencies must retain the original version.
  const original = await read(viewer);
  assert.throws(prepare, /ENOENT.*node_modules/);
  assert.equal(await read(viewer), original);

  // Supply the installed manifests and license files used by the real inventory check.
  const { dependencies, devDependencies } = JSON.parse(await read('package.json'));
  for (const pkg of Object.keys({ ...dependencies, ...devDependencies })) {
    const dir = path.join('node_modules', pkg);
    for (const file of await fs.readdir(path.join(root, dir)))
      if (file === 'package.json' || file.startsWith('LICENSE')) await copy(path.join(dir, file));
  }
  prepare();
  assert.deepEqual(JSON.parse(await read(viewer)), { ...JSON.parse(original), version: '9.8.7-rc.1' });
  assert.ok((await read('TPIP.md')).includes('viewer npm package 9.8.7-rc.1,'));
  for (const file of manifests)
    assert.equal(await read(file), await fs.readFile(path.join(root, file), 'utf8'));
});
