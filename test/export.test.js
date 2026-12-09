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
const path = require('node:path');
const os = require('node:os');
const { writeHtml, writeTables, table, evidence } = require('../examples/integrations/viewer-report');
const { Viewer } = require('../packages/viewer-ui');
const capture = {
  label: '3',
  unit: 'ns',
  start: 0,
  end: 2,
  streams: [
    {
      id: 's',
      label: 'Sensors',
      signals: [
        {
          id: 'x',
          label: 'current, measured',
          unit: 'mA',
          samples: [
            { time: 0, value: 42 },
            { time: 2, value: -8 },
          ],
        },
        { id: 'y', label: 'voltage', unit: 'V', samples: [{ time: 1, value: 5 }] },
      ],
    },
  ],
};
test('standalone HTML preserves full licenses as readable, escaped notices', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-html-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const assets = path.join(dir, 'assets');
  await fs.mkdir(path.join(assets, 'codicons'), { recursive: true });
  const codicons = path.dirname(require.resolve('@vscode/codicons/package.json'));
  const license = await fs.readFile(path.join(__dirname, '../LICENSE'), 'utf8');
  const notices = (await Promise.all(
    ['LICENSE', 'LICENSE-CODE'].map((file) => fs.readFile(path.join(codicons, file), 'utf8')),
  )).join('\n\n') + '\nAttribution: <Example & Co> "quoted"\n</pre><script>unsafe()</script>';
  const files = {
    'viewer.css': '', 'viewer.js': '', 'offline-worker.js': '', 'report-browser.js': '',
    'codicons/codicon.css': '@font-face{src:url(codicon.ttf)}',
    'codicons/codicon.ttf': Buffer.from('font'),
    LICENSE: license, 'THIRD_PARTY_NOTICES.txt': notices,
  };
  await Promise.all(Object.entries(files).map(([file, content]) =>
    fs.writeFile(path.join(assets, file), content),
  ));
  const target = path.join(dir, 'trace.html');
  await writeHtml(target, assets, capture);
  const html = await fs.readFile(target, 'utf8');
  assert.match(html, /<details id="licenses"><summary>Licenses and third-party notices<\/summary>/);
  const textContent = (id) => {
    const text = html.match(new RegExp(`<pre id="${id}">([^]*?)<\\/pre>`))[1];
    return text.replace(/&(lt|gt|amp|quot|#39);/g, (_, entity) =>
      ({ lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'" })[entity],
    );
  };
  assert.equal(textContent('project-license'), license);
  assert.equal(textContent('third-party-notices'), notices);
  assert.ok(!html.includes('<script>unsafe()</script>'));
  assert.match(html, /Git Logo by/);
  assert.match(html, /MIT License/);

  await fs.unlink(path.join(assets, 'THIRD_PARTY_NOTICES.txt'));
  await assert.rejects(writeHtml(target, assets, capture), { code: 'ENOENT' });
  assert.equal(await fs.readFile(target, 'utf8'), html, 'failed export preserves the prior report');
});

test('measurement export filters by signal and time and quotes text fields', () => {
  assert.equal(
    table(capture, { format: 'csv', signalIds: ['x'], start: 1 }),
    'Wall clock (ns),Stream,Signal,Value,Unit\r\n2,Sensors,"current, measured",-8,mA\r\n',
  );
  assert.deepEqual(
    evidence(capture).evidence.map((e) => [e.id, e.count, e.minimum.time, e.maximum.time]),
    [
      ['E1', 2, 2, 0],
      ['E2', 1, 1, 1],
    ],
  );
  const annotated = structuredClone(capture);
  annotated.streams[0].signals.push({
    id: 'words', infoOnly: true, samples: [{ time: 1, value: 7, display: 'seven' }],
  });
  assert.equal(table(annotated), table(capture));
  assert.deepEqual(evidence(annotated), evidence(capture));
});

test('CSV and TSV export the recorded timeslot of each selected measurement', () => {
  const source = structuredClone(capture);
  source.streams[0].signals[0].samples[1].timeslot = 0;
  assert.equal(
    table(source, { format: 'tsv', streamIds: ['s'], start: 1 }),
    'Wall clock (ns)\tStream\tSignal\tValue\tUnit\tTimeslot\r\n' +
      '1\tSensors\tvoltage\t5\tV\t\r\n' +
      '2\tSensors\tcurrent, measured\t-8\tmA\t0\r\n',
  );
  assert.equal(
    table(source, { format: 'csv', streamIds: ['s'], signalIds: ['x'], start: 2 }),
    'Wall clock (ns),Stream,Signal,Value,Unit,Timeslot\r\n2,Sensors,"current, measured",-8,mA,0\r\n',
  );
  assert.equal(table(source, { streamIds: ['other'] }), 'Wall clock (ns),Stream,Signal,Value,Unit\r\n');
});

test('a focused analysis report starts on that presentation and exports its source selection and display options', () => {
  const analysis = { id: 'spectrum', streamId: 's', view: 'spectrogram', inputs: ['x'] };
  const view = Object.assign(Object.create(Viewer.prototype), {
    options: { focused: { id: analysis.id, inputs: analysis.inputs } },
    signalMap: new Map([['x', { streamId: 's' }], [analysis.id, analysis]]),
    tracks: [{ ids: [analysis.id] }], streams: () => [{ id: 's' }],
    fieldSelection: new Map([['x', true]]), shownViews: new Set(),
    waveformRowIds: new Set(['shared']), timeSlotOverlays: new Set(['overlay']),
    start: 1, span: 5, marker: 3,
  });
  assert.deepEqual(view.exportSelection(), {
    streamIds: ['s'], visibleStreams: ['s'], signalIds: ['x'], visibleSignals: [],
    shownViews: ['spectrum'], waveformRows: ['shared'], timelineLayers: {},
    timeSlotOverlays: ['overlay'], start: 1, end: 6, cursor: 3,
  });
});
test('split export preserves existing files and cleans up incomplete output', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-table-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'trace.csv'),
    collision = path.join(dir, 'trace.002.csv');
  await fs.writeFile(collision, 'prior export');
  await assert.rejects(writeTables(target, capture, { format: 'csv', maxRows: 2 }), { code: 'EEXIST' });
  assert.deepEqual(await fs.readdir(dir), ['trace.002.csv']);
  assert.equal(await fs.readFile(collision, 'utf8'), 'prior export');
  await fs.unlink(collision);
  await writeTables(target, capture, { format: 'csv', maxRows: 2 });
  assert.equal((await fs.readFile(path.join(dir, 'trace.001.csv'), 'utf8')).trim().split('\r\n').length, 3);
  assert.match(await fs.readFile(collision, 'utf8'), /2,Sensors,/);
});

test('merged tables retain source order at tied times and exact integral text', () => {
  const source = {
    unit: 'ns',
    streams: [
      {
        label: 'A',
        signals: [
          {
            id: 'x',
            label: 'x',
            samples: [
              { time: 0, value: 0 },
              { time: 3, value: 2 ** 60, rawValue: '1152921504606846977', display: '1152921504606846977' },
            ],
          },
          {
            id: 'y',
            label: 'y',
            samples: [
              { time: 2, value: 20 },
              { time: 3, value: 30 },
              { time: 3, value: 31 },
            ],
          },
          {
            id: 'z',
            label: 'z',
            samples: [
              { time: 1, value: 10 },
              { time: 4, value: 40 },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(table(source, { start: 1, end: 3 }).trimEnd().split('\r\n').slice(1), [
    '1,A,z,10,',
    '2,A,y,20,',
    '3,A,x,1152921504606846977,',
    '3,A,y,30,',
    '3,A,y,31,',
  ]);
});
