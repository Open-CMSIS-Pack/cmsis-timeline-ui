/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// generated with AI

'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const project = path.join(root, 'packages', 'viewer-ui');
const codicons = path.dirname(require.resolve('@vscode/codicons/package.json'));

async function buildViewerUi(out) {
  const iconOut = path.join(out, 'codicons');
  await fs.mkdir(iconOut, { recursive: true });
  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(project, 'viewer.js')],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'chrome120',
      outfile: path.join(out, 'viewer.js'),
      legalComments: 'eof',
      logLevel: 'warning',
    }),
    fs.copyFile(path.join(project, 'viewer.css'), path.join(out, 'viewer.css')),
    ...['codicon.ttf', 'codicon.css'].map((file) =>
      fs.copyFile(path.join(codicons, 'dist', file), path.join(iconOut, file)),
    ),
  ]);
}

async function main() {
  const out = path.join(project, 'dist');
  await buildViewerUi(out);
  const notices = await Promise.all(
    ['LICENSE', 'LICENSE-CODE'].map(async (file) => {
      const license = await fs.readFile(path.join(codicons, file), 'utf8');
      return `@vscode/codicons — ${file}\n\n${license}`;
    }),
  );
  await Promise.all([
    fs.copyFile(path.join(root, 'LICENSE'), path.join(out, 'LICENSE')),
    fs.writeFile(path.join(out, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n')),
  ]);

  if (process.argv.includes('--pack')) {
    const artifacts = path.join(root, 'artifacts');
    await fs.mkdir(artifacts, { recursive: true });
    execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--pack-destination', artifacts], {
      cwd: project,
      stdio: 'inherit',
    });
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = { buildViewerUi };
