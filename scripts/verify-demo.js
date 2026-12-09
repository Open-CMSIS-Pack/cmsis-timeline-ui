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

// Builds and runs the demo in an isolated Extension Development Host.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { build } = require('./build');

async function prepareSdsRecording(recording) {
  await fs.writeFile(
    path.join(recording, 'fixture.sdsio.yml'),
    'sdsio:\n  streams:\n    - name: Signal\n    - name: Cam\n      display: hide\n',
  );
  await fs.writeFile(
    path.join(recording, 'Cam.sds.yml'),
    'sds:\n  name: Camera\n  sample-frequency: 1000\n  content: [{image: {pixel_format: RGB565, width: 3, height: 1, stride_bytes: 8}}]\n',
  );
  await fs.writeFile(
    path.join(recording, 'Cam.4.sds'),
    Buffer.from([0, 0, 0, 0, 8, 0, 0, 0, 0, 248, 224, 7, 31, 0, 0, 0]),
  );
  await fs.writeFile(
    path.join(recording, 'Signal.sds.yml'),
    'sds:\n  name: Signal\n  description: Paired measurements\n  tick-frequency: 1000\n  content:\n    - value: voltage\n      type: uint16_t\n      unit: mV\n    - value: current\n      type: uint16_t\n      unit: mA\n',
  );
  const data = Buffer.alloc(36);
  for (let i = 0; i < 3; i++) {
    data.writeUInt32LE(i * 10, i * 12);
    data.writeUInt32LE(4, i * 12 + 4);
    data.writeUInt16LE(10 + i, i * 12 + 8);
    data.writeUInt16LE(20 - i, i * 12 + 10);
  }
  await fs.writeFile(path.join(recording, 'Signal.4.sds'), data);
}

async function main() {
  const example = process.argv[2] || 'sds-viewer';
  const project = await build(example);
  const suite = example === 'analyzer-backends' ? 'vscode-analyzer-smoke.cjs' : 'vscode-smoke.cjs';
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-demo-check-'));
  const user = path.join(temp, 'profile'),
    extensions = path.join(temp, 'extensions'),
    recording = path.join(temp, 'data');
  try {
    await fs.mkdir(recording);
    if (example === 'sds-viewer') await prepareSdsRecording(recording);
    const env = { ...process.env, TIMELINE_SMOKE_ROOT: temp };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.VSCODE_IPC_HOOK_CLI;
    const defaultApp = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
    await exec(
      process.env.VSCODE_EXECUTABLE_PATH || defaultApp,
      [
        '--user-data-dir', user,
        '--extensions-dir', extensions,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-updates',
        '--disable-telemetry',
        '--disable-gpu',
        '--extensionDevelopmentPath=' + project,
        '--extensionTestsPath=' + path.join(__dirname, suite),
        recording,
      ],
      {
        env,
        timeout: 110000,
        maxBuffer: 5 * 1024 * 1024,
      },
    );
    console.log(await fs.readFile(path.join(temp, 'result.txt'), 'utf8'));
  } catch (error) {
    console.error('Isolated profile and logs:', temp);
    throw error;
  }
  await fs.rm(temp, { recursive: true, force: true });
}
main().catch((err) => {
  console.error(err.stderr || err, err.stdout || '');
  process.exitCode = 1;
});
