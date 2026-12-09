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

const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const { buildViewerUi } = require('./build-viewer-ui');
const { checkTpip } = require('./tpip');

const root = path.join(__dirname, '..');

async function build(example = 'sds-viewer') {
  if (!['sds-viewer', 'analyzer-backends'].includes(example))
    throw new Error('Unknown example extension: ' + example);

  await checkTpip(example === 'sds-viewer'
    ? ['@vscode/codicons', 'ws', 'yaml', 'esbuild'] : ['ws', 'esbuild']);

  const project = path.join(root, 'extensions', example);
  const out = path.join(project, 'dist');
  await fs.mkdir(out, { recursive: true });
  const bundle = (entry, filename, platform) =>
    esbuild.build({
      entryPoints: [path.resolve(root, entry)],
      bundle: true,
      platform,
      format: platform === 'node' ? 'cjs' : 'iife',
      target: platform === 'node' ? 'node20' : 'chrome120',
      external: platform === 'node' ? ['vscode', 'bufferutil', 'utf-8-validate'] : [],
      outfile: path.join(out, filename),
      sourcemap: platform === 'node',
      legalComments: 'eof',
      logLevel: 'warning',
    });

  const bundles = [
    bundle(path.join(project, 'src', 'extension.js'), 'extension.js', 'node'),
    bundle('examples/backends/viewer-backend/worker.js', 'worker.js', 'node'),
  ];
  if (example === 'sds-viewer') {
    bundles.push(
      bundle('examples/backends/sds-backend/index.js', 'sds.cjs', 'node'),
      bundle('examples/backends/viewer-comparison/index.js', 'comparison.cjs', 'node'),
      bundle('examples/integrations/viewer-report/offline-worker.js', 'offline-worker.js', 'browser'),
      bundle('examples/integrations/viewer-host-vscode/media-client.js', 'media-client.js', 'browser'),
      bundle('examples/integrations/viewer-report/browser.js', 'report-browser.js', 'browser'),
      buildViewerUi(out),
    );
  } else {
    bundles.push(bundle('examples/backends/analyzer-backends/index.js', 'analyzer.cjs', 'node'));
  }
  await Promise.all(bundles);
  return project;
}

if (require.main === module)
  build(process.argv[2]).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
module.exports = { build };
