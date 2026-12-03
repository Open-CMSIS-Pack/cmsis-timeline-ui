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

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ProjectViews } = require('../view-state');

test('recording views survive immediate reopen, concurrent windows, variants and a moved project', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-view-state-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let directory = path.join(root, 'original');
  await fs.mkdir(directory);
  const source = (label, variant = 'recording') => {
    const file = path.join(directory, 'Demo.sdsio.yml');
    return { path: file, projectPath: file, directory, label, variant };
  };
  const store = new ProjectViews(assert.fail);
  const other = new ProjectViews(assert.fail);
  const view = { unit: 'ns', start: -10, span: 40, cursor: 12, scrollTop: 95,
    timelineLayers: { grid: false },
    timeSlotOverlays: [JSON.stringify(['Sensor', 'volts'])],
    focus: { stream: 'Sensor', signal: 'volts', lane: 'volts' } };
  assert.equal(await store.read(source('a')), undefined);
  store.remember(source('a'), { ...view, streams: { Sensor: false } });
  store.remember(source('a'), { ...view, start: 7 });
  assert.deepEqual(await store.read(source('a')), { ...view, start: 7 });
  other.remember(source('a', 'playback'), view);
  other.remember(source('b'), { ...view, span: 50 });
  await Promise.all([store.flush(), other.flush()]);
  const moved = path.join(root, 'moved');
  await fs.rename(directory, moved);
  directory = moved;
  assert.deepEqual(await other.read(source('a')), { ...view, start: 7 });
  assert.deepEqual(await store.read(source('a', 'playback')), view);
  assert.deepEqual(await store.read(source('b')), { ...view, span: 50 });
  const solo = { path: path.join(directory, 'Sensor.a.sds'), label: 'a' };
  const standalone = { ...view, signals: { volts: false }, streams: { Sensor: true } };
  store.remember(solo, standalone);
  await store.flush();
  assert.deepEqual(await other.read(solo), standalone);
  const sidecar = solo.path + '.view.json';
  await fs.writeFile(sidecar, '{"version":2,"views":{}}');
  const warnings = [];
  const reader = new ProjectViews((file) => warnings.push(file));
  assert.equal(await reader.read(solo), undefined);
  reader.remember(solo, view);
  await reader.flush();
  assert.deepEqual(warnings, [sidecar]);
  assert.equal(await fs.readFile(sidecar, 'utf8'), '{"version":2,"views":{}}');
});

test('panel snapshots restore independent positions and visibility without publishing project defaults', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-view-panels-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'storage', 'panels.json');
  const panel = key => ({ file, key, createDirectory: true });
  const source = { path: path.join(root, 'speech.sdsio.yml'), projectPath: path.join(root, 'speech.sdsio.yml'),
    label: '1', directory: root };
  const host = new ProjectViews(assert.fail);
  const secondHost = new ProjectViews(assert.fail);
  const a = { unit: 'ns', start: 4, span: 90, streams: { audio: true }, signals: { pcm: true } };
  const b = { ...a, start: 14, signals: { pcm: false } };
  host.rememberAt(panel('main'), a);
  secondHost.rememberAt(panel('focused'), b);
  assert.deepEqual(await host.readAt(panel('main')), a);
  await Promise.all([host.flush(), secondHost.flush()]);
  const reopened = new ProjectViews(assert.fail);
  assert.deepEqual(await reopened.readAt(panel('main')), a);
  assert.deepEqual(await reopened.readAt(panel('focused')), b);
  assert.equal(await reopened.read(source), undefined);
});
