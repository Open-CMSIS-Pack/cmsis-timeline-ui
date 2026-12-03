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

// Runs against the installed package in a separate VS Code profile on macOS.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);

async function prepareSdsRecording(recording, harness) {
  await fs.symlink(path.resolve(__dirname, '../examples/backends/viewer-backend'), path.join(harness, 'viewer-backend'), 'dir');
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
  const analyzer = process.argv[2] === '--analyzer-backends';
  const example = analyzer ? 'analyzer-backends' : 'sds-viewer';
  const manifest = require('../extensions/' + example + '/package.json');
  const suite = analyzer ? 'vscode-analyzer-smoke.cjs' : 'vscode-smoke.cjs';
  const archive = path.resolve(process.argv[analyzer ? 3 : 2] ||
    path.join(__dirname, '..', 'artifacts', manifest.name + '-' + manifest.version + '.vsix'));
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-vsix-check-'));
  const user = path.join(temp, 'profile'),
    extensions = path.join(temp, 'extensions'),
    recording = path.join(temp, 'data');
  const harness = path.join(temp, 'harness');
  const args = ['--user-data-dir', user, '--extensions-dir', extensions];
  try {
    await fs.mkdir(recording);
    await fs.mkdir(harness);
    if (!analyzer) await prepareSdsRecording(recording, harness);
    await fs.writeFile(
      path.join(harness, 'package.json'),
      JSON.stringify({
        name: 'timeline-smoke-runner',
        publisher: 'local',
        version: '0.0.1',
        engines: { vscode: '^1.104.0' },
        main: './entry.js',
      }),
    );
    await fs.writeFile(path.join(harness, 'entry.js'), 'exports.activate = () => {};');
    await fs.copyFile(path.join(__dirname, suite), path.join(harness, 'suite.cjs'));
    const env = { ...process.env, TIMELINE_SMOKE_ROOT: temp };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.VSCODE_IPC_HOOK_CLI;
    await exec(process.env.CODE_CLI || 'code', [...args, '--install-extension', archive, '--force'], {
      env,
      timeout: 60000,
    });
    const defaultApp = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
    await exec(
      process.env.VSCODE_EXECUTABLE_PATH || defaultApp,
      [
        ...args,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-updates',
        '--disable-telemetry',
        '--disable-gpu',
        '--extensionDevelopmentPath=' + harness,
        '--extensionTestsPath=' + path.join(harness, 'suite.cjs'),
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
