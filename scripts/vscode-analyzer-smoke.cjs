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

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');

exports.run = async () => {
  const extension = vscode.extensions.getExtension('local.timeline-analyzer-backends');
  assert.ok(extension);
  const { createController } = await extension.activate();
  const controller = createController({
    kind: 'ulinkplus',
    samples: [{ time: 0, current: 0.002 }, { time: 1000000, current: 0.003 }],
  });
  try {
    const view = await controller.openView();
    const catalogue = await controller.getCatalogue(view.token);
    assert.ok(catalogue.signals.some(signal => signal.id === 'current'));
    const result = await controller.call('statistics', { start: 0, end: 1000000 }, view.token);
    assert.equal(result.chargeC, 0.000002);
    await controller.closeView(view.token);
  } finally {
    await controller.dispose();
  }
  await fs.writeFile(path.join(process.env.TIMELINE_SMOKE_ROOT, 'result.txt'),
    'Installed analyzer VSIX activated and queried the bundled measurement worker.');
};
