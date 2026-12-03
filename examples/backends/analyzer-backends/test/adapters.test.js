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
const net = require('node:net');
const { once } = require('node:events');
const { openSource } = require('..');

test('ctrace reads original CSV rows, preserves 64-bit cycles and maps wallclock using the supplied clock', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'analyzer-csv-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'trace.csv');
  await fs.writeFile(
    file,
    'cycles,stream,type,index,value,pc,address,note\n9007199254740993,S,dwt,0,0x20,,,"first, value"\n9007199254740997,S,dwt,0,0x40,,,second\n',
  );
  const src = await openSource({ kind: 'ctrace-csv', path: file, clockHz: 200000000 });
  const signal = src.catalogue().signals[0].id;
  const cur = src.cursor({ signalId: signal, time: 21 });
  assert.equal(cur.value, 64);
  assert.equal(cur.time, 20);
  assert.equal(cur.cycles, '9007199254740997');
  assert.equal(src.originalRecords()[0].note, 'first, value');
  const vals = await src.viewport(
    { signalId: signal, graphType: 1 },
    { t0: 10, dt: 5, width: 4 },
    { signal: new AbortController().signal },
  );
  assert.deepEqual(
    vals.points.map((p) => [p.x, p.next]),
    [
      [-1, 32],
      [2, 64],
    ],
  );
});

test(
  'ctrace live requests the decoded event stream and adds a lane as data arrives',
  { timeout: 5000 },
  async (t) => {
    const server = net.createServer((socket) => {
      socket.write('{"type":"hello","protocol":"ctrace.events.v1"}\n');
      socket.once('data', (data) => {
        const { kind } = JSON.parse(data).subscription;
        assert.ok(['dtrace', 'exception', 'context-state', 'overflow', 'terminal'].includes(kind));
        socket.write(JSON.stringify({ type: 'subscribed', subscription: { kind } }) + '\n');
        if (kind !== 'dtrace') return;
        socket.write(
          '{"type":"event","event":{"kind":"dtrace","comparator":1,"value":7,"tcyc":9007199254740999}}\n',
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let signalReady;
    const ready = new Promise((resolve) => {
      signalReady = resolve;
    });
    const src = await openSource(
      { kind: 'ctrace-live', port: server.address().port, clockHz: 100000000 },
      {
        notify(event) {
          if (event === 'catalogue') signalReady();
        },
      },
    );
    t.after(() => {
      src.dispose();
      server.close();
    });
    await ready;
    const id = src.catalogue().signals[0].id;
    assert.equal(src.cursor({ signalId: id, time: 0 }).cycles, '9007199254740999');
  },
);

test('calibrated ULINKplus samples retain instrument clipping, integration, filters and freeze', async () => {
  const src = await openSource({
    kind: 'ulinkplus',
    currentRange: { min: 0, max: 0.003 },
    samples: [
      { time: 0, current: 0.002, voltage: 3.3, coreClock: 100e6 },
      { time: 1e9, current: 0.004, voltage: 3.2 },
      { time: 2e9, current: 0.004 },
    ],
  });
  assert.equal(src.statistics({ start: 0, end: 2e9 }).chargeC, 0.006);
  src.calibrate({ time: 0 });
  src.setFilter({ filterHz: 5000 });
  src.freeze();
  assert.equal(src.catalogue().filterHz, 5000);
  assert.equal(src.statistics({ start: 0, end: 2e9 }).chargeC, 0.002);
  src.appendMeasurements({ samples: [{ time: 3e9, current: 0.004 }] });
  assert.equal(src.statistics({}).duration, 2e9);
  src.resume();
  assert.equal(src.statistics({}).duration, 3e9);
  assert.ok(src.snapshot().capture.streams[0].quality.some((r) => r.what === 5));
});

test('frozen current filters integrate the held input across cell boundaries', async () => {
  const src = await openSource({
    kind: 'ulinkplus',
    filterHz: 5000,
    samples: [
      { time: 0, current: 0 },
      { time: 150000, current: 1 },
      { time: 250000, current: 3 },
      { time: 400000, current: 3 },
    ],
  });
  assert.equal(src.cursor({ signalId: 'current', time: 200000 }).value, 3);
  src.freeze();
  assert.equal(src.cursor({ signalId: 'current', time: 0 }).value, 0.25);
  assert.equal(src.cursor({ signalId: 'current', time: 200000 }).value, 2.5);
  src.calibrate({ signalId: 'current', time: 150000, enabled: true });
  assert.equal(src.cursor({ signalId: 'current', time: 200000 }).value, 1.5);
  src.calibrate({ signalId: 'current', enabled: false });
  assert.equal(src.catalogue().zero, 0);
});

test('measurement capture contains original acquisitions across display bins, zoom and freeze', async () => {
  const samples = [{ time: 0, current: 1 }, { time: 1, current: 2, voltage: 3.3 },
    { time: 1, current: 8 }, { time: 9, current: 4, coreClock: 1e8 }];
  const src = await openSource({ kind: 'ulinkplus', filterHz: 5000, samples, currentRange: { min: 0, max: 5 } });
  src.calibrate({ time: 0 });
  src.freeze();
  src.appendMeasurements({ samples: [{ time: 12, current: 3 }] });
  assert.equal(src.snapshot().fields.get('current').samples.length, 1);
  const capture = src.exportCapture({ start: 1, end: 1, width: 1 });
  assert.deepEqual([capture.start, capture.end], [0, 12]);
  const stream = capture.streams[0];
  assert.equal(stream.blocks.length, 5);
  const current = stream.signals.find((s) => s.id === 'current');
  assert.deepEqual(current.samples.map((r) => [r.time, r.rawValue, r.value]),
    [[0, 1, 0], [1, 2, 1], [1, 8, 7], [9, 4, 3], [12, 3, 2]]);
  assert.equal(stream.signals.find((s) => s.id === 'voltage').samples.length, 1);
  assert.deepEqual(stream.quality, [{ time: 1, end: 1, what: 5 }]);
});

test('ctrace capture includes pending live observations and retained untimed records while frozen', () => {
  const { CtraceSource } = require('../ctrace');
  const src = new CtraceSource({ clockHz: 1e9 }, {});
  src.append({ stream: 'A', cycles: '123', type: 'dwt', value: 1 });
  src.freeze();
  src.append({ stream: 'A', cycles: '124', type: 'dwt', value: 2 });
  src.append({ stream: 'B', type: 'terminal', note: 'no clock' });
  const capture = src.exportCapture({ start: 0, end: 0 });
  assert.deepEqual(capture.streams[0].signals[0].samples.map((r) => r.value), [1, 2]);
  assert.deepEqual(capture.untimedRecords, [{ streamId: 'B', record: src.originalRecords()[2] }]);
  assert.deepEqual(src.exportCapture({ streamIds: ['A'] }).untimedRecords, []);
  assert.equal(capture.end, 1);
});

test('TSP reads indexed XY, time-graph states and table events with epoch-nanosecond precision', async () => {
  const epoch = 1700000000000000000n;
  const xyRequests = [];
  let attempts = 0;
  const fake = async (url, options) => {
    const pathname = new URL(url).pathname;
    const resource = pathname.split('/').at(-1);
    const reply = (value) => new Response(typeof value === 'string' ? value : JSON.stringify(value));
    if (resource === 'experiments') return reply([{ UUID: 'e' }]);
    if (resource === 'e')
      return reply('{"name":"Capture","start":' + epoch + ',"end":' + (epoch + 100n) + '}');
    if (resource === 'outputs')
      return reply([
        { id: 'w', name: 'Wave', type: 'TREE_TIME_XY' },
        { id: 'g', name: 'States', type: 'TIME_GRAPH' },
        { id: 't', name: 'Events', type: 'TABLE' },
      ]);
    if (resource === 'tree') return reply({ model: { entries: [{ name: 'Sensor', id: 42, parentId: -1 }] } });
    if (resource === 'columns')
      return reply({
        model: [
          { name: 'Timestamp ns', id: 1 },
          { name: 'Contents', id: 2 },
        ],
      });
    if (resource === 'xy') {
      xyRequests.push(options.body);
      if (!attempts++) return reply({ status: 'RUNNING' });
      return reply(
        '{"model":{"series":[{"seriesId":42,"xValues":[' +
          (epoch + 10n) +
          ',' +
          (epoch + 19n) +
          '],"yValues":[1,5]}]}}',
      );
    }
    if (resource === 'states')
      return reply(
        '{"model":{"rows":[{"entryId":42,"states":[{"start":' +
          epoch +
          ',"end":' +
          (epoch + 20n) +
          ',"label":"Run"}]}]}}',
      );
    if (resource === 'lines')
      return reply({
        model: {
          size: 1,
          columnIds: [1, 2],
          lines: [{ cells: [{ content: String(epoch + 20n) }, { content: 'Wake' }] }],
        },
      });
    throw Error(resource);
  };
  const src = await openSource({ kind: 'tsp', url: 'http://tsp.test/', fetch: fake });
  const cat = src.catalogue();
  assert.deepEqual(cat.range, { start: 0, end: 100 });
  assert.ok(!cat.capabilities.includes('exportCapture'));
  const [xy, state, event] = cat.signals,
    ctx = { signal: new AbortController().signal },
    r = { t0: 0, dt: 10, width: 4, start: 0, end: 40 };
  const full = await src.viewport({ signalId: xy.id }, r, ctx);
  assert.equal(full.points[0].max, 5);
  assert.equal(full.continuesRight, false);
  assert.ok(xyRequests[0].includes(String(epoch + 40n)));
  const between = await src.viewport({ signalId: xy.id }, { ...r, t0: 15, dt: 1, width: 4 }, ctx);
  assert.deepEqual(between, { points: [{ x: -1, min: 1, max: 1, next: 1 }], continuesRight: true });
  assert.deepEqual((await src.viewport({ signalId: xy.id }, { ...r, t0: 20 }, ctx)).points, []);
  assert.equal((await src.viewport({ signalId: state.id }, r, ctx)).items[0].text, 'Run');
  assert.ok((await src.viewport({ signalId: event.id }, r, ctx)).items[0].text.includes('Wake'));
  assert.deepEqual(await src.transition({ signalId: xy.id, time: 17, mode: 'snap' }, ctx), {
    time: 19,
    precision: 'provider-sampled',
  });
  assert.equal((await src.navigate({ streamIds: ['t'], time: 17, mode: 'next' }, ctx)).time, 20);
  assert.equal(src.fit({ streamIds: [] }), null);
});
