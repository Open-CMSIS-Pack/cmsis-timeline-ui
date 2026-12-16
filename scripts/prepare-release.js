// Copyright 2026 Arm Limited
// SPDX-License-Identifier: Apache-2.0

'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { writeTpip } = require('./tpip');

async function main() {
  const [version, ...extra] = process.argv.slice(2);
  // Require an explicit release number. npm validates the full SemVer syntax.
  if (!process.env.npm_execpath || extra.length || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(version))
    throw new Error('Usage: npm run release:prepare -- <version>');

  const project = path.join(__dirname, '../packages/viewer-ui');
  const manifest = path.join(project, 'package.json');
  const original = await fs.readFile(manifest);
  execFileSync(process.execPath, [
    process.env.npm_execpath, 'version', version,
    '--no-git-tag-version', '--allow-same-version', '--ignore-scripts',
  ], { cwd: project, stdio: ['ignore', 'ignore', 'inherit'] });

  try {
    await writeTpip();
  } catch (error) {
    // A missing development dependency or failed inventory review must not leave a version bump.
    await fs.writeFile(manifest, original);
    throw error;
  }
  console.log(`Prepared cmsis-timeline-ui ${version}. Review the changes before tagging.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
