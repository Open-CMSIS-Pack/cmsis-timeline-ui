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

'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const { buildViewerUi } = require('../../../scripts/build-viewer-ui');
const { checkTpip, thirdPartyNotices } = require('../../../scripts/tpip');

async function build() {
  await checkTpip(['@vscode/codicons', 'ws', 'esbuild']);
  const out = path.join(__dirname, 'dist');
  const viewer = path.join(out, 'node_modules', 'cmsis-timeline-ui');
  const backend = path.resolve(__dirname, '../../backends/viewer-backend');
  await fs.mkdir(viewer, { recursive: true });
  await Promise.all([
    buildViewerUi(path.join(viewer, 'dist')),
    fs.copyFile(require.resolve('../../../packages/viewer-ui/package.json'), path.join(viewer, 'package.json')),
    ...['server.cjs', 'source.cjs'].map(file => fs.copyFile(path.join(__dirname, file), path.join(out, file))),
    fs.copyFile(path.resolve(__dirname, '../../../LICENSE'), path.join(out, 'LICENSE')),
    thirdPartyNotices(['@vscode/codicons', 'ws']).then(text =>
      fs.writeFile(path.join(out, 'THIRD_PARTY_NOTICES.txt'), text)),
    esbuild.build({
      entryPoints: { controller: path.join(backend, 'index.js'), worker: path.join(backend, 'worker.js') },
      bundle: true, platform: 'node', target: 'node22', format: 'cjs',
      external: ['bufferutil', 'utf-8-validate'], legalComments: 'eof',
      outdir: path.join(out, 'runtime'),
    }),
  ]);
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
