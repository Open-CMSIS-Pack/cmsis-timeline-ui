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
const { ReportSource, attach } = require('../../../integrations/viewer-report/offline-worker');

function capture() {
  const sig = { id: 'a', streamId: 's', label: 'temperature', graphType: 1, unit: 'K', rangeScopeIds: [2] };
  return {
    unit: 'ns',
    start: 0,
    end: 100,
    catalogue: {
      unit: 'ns',
      sourceId: 'capture',
      signals: [sig, { id: '$tags', streamId: '$tags', graphType: 2, rangeScopeIds: [7] }],
      tree: [],
      streams: [{ id: 's', start: 0, end: 99, blockCount: 3 }],
      rangeScopes: [
        { id: 2, scope: 'stream', streamId: 's' },
        { id: 7, scope: 'stream', streamId: '$tags' },
      ],
    },
    streams: [
      {
        id: 's',
        kind: 'values',
        quality: [{ time: 10, end: 20, what: 2 }],
        blocks: [
          { time: 0, timeslot: 0, size: 8, records: [{ v: 3 }] },
          { time: 10, timeslot: 1, size: 12 },
          { time: 99, timeslot: 9, size: 0 },
        ],
        signals: [
          {
            ...sig,
            samples: [
              { time: 0, value: 3 },
              { time: 5, value: 3 },
              { time: 10, value: 7 },
              { time: 10, value: 9 },
            ],
          },
        ],
      },
    ],
    tags: [{ streamId: 's', text: 'test tag', time: 10, end: 100 }],
  };
}

test('an offline filmstrip magnifies a whole native frame without copying pixels into a larger PNG', async () => {
  const c = capture();
  const frame = { time: 0, width: 4, height: 2, src: 'data:image/png;base64,AA==' };
  c.streams = [{ id: 'cam', kind: 'image', blocks: [{ time: 0, size: 16, frames: [frame] }] }];
  c.catalogue.streams = [{ id: 'cam', kind: 'image' }];
  c.catalogue.signals = [{ id: 'frame', streamId: 'cam', graphType: 4 }];
  const source = new ReportSource(c);
  const { items } = await source.viewport(
    { signalId: 'frame', graphType: 4, height: 90, acceptSourceRect: true },
    { t0: 0, dt: 1, width: 400 },
    new AbortController().signal,
  );
  assert.deepEqual(items, [
    {
      x: 0,
      width: 180,
      height: 90,
      sourceX: 0,
      sourceWidth: 4,
      sourceHeight: 2,
      time: 0,
      src: frame.src,
    },
  ]);
  assert.equal(source.inspect({ streamId: 'cam', time: 0 }).image, frame);
  assert.equal(source.inspect({ streamId: 'cam', time: 0, includeImage: false }).image, undefined);
});

test('report exports keep nested presentation groups for selected signals', () => {
  const input = capture();
  input.catalogue.tree = [
    { id: 'outer', children: [{ id: 's', children: [{ id: 'rowA', signalId: 'a' }] }] },
  ];
  const source = new ReportSource(input);
  const selected = source.exportCapture({ streamIds: ['s'], signalIds: ['a'] });
  assert.equal(selected.catalogue.tree[0].children[0].children[0].signalId, 'a');
  assert.deepEqual(
    selected.catalogue.signals.map((s) => s.id),
    ['a', '$tags'],
  );
  assert.deepEqual(selected.tags, input.tags);
});

test('report fit keeps terminal point slots and tags inside the visible range', async () => {
  const input = capture();
  input.catalogue.streams[0].end = 100;
  input.catalogue.rangeScopes[0].blockTimeSlots = true;
  input.streams[0].blocks = [{ time: 100, end: 100, timeslot: 10, size: 0 }];
  input.tags = [{ streamId: 's', text: 'last point', time: 100, end: 100 }];
  const source = new ReportSource(input);
  assert.deepEqual(source.fit({}), { start: 0, end: 100 });

  const messages = [];
  const scope = { postMessage: (message) => messages.push(message) };
  attach(scope);
  const send = (data) => scope.onmessage({ data });
  await send({ type: 'init', capture: input });
  await send({ type: 'register', version: '1.0' });
  await send({ type: 'call', sessionId: 1, requestId: 2, method: 'fit' });
  const fit = messages.find((message) => message.type === 'result').result;
  assert.ok(fit.end > 100);
  assert.deepEqual(messages[0].catalogue.range, fit);
  const req = { ...fit, t0: 0, dt: fit.end / 100, width: 100, includeTimeSlots: true };
  assert.ok(source.ranges(2, req).some(r => r.x1 === 99 && r.x2 === 99 && r.what === 0x17));
  await send({ type: 'call', sessionId: 1, requestId: 3, method: 'timeSlot',
    params: { scopeId: 2, mode: 'at', time: 99.5, start: 99 * req.dt, end: fit.end } });
  assert.deepEqual(messages.at(-1).result, { time: 100, end: 100 });
  const tags = await source.viewport({ signalId: '$tags', graphType: 2 }, req);
  assert.equal(tags.items[0].x, 99);
});

test('offline scalar, inspection, strict navigation, scope ranges, quality and selection use the exported recordings', async () => {
  const source = new ReportSource(capture());
  const r = { start: 4, end: 12, t0: 4, dt: 2, width: 4 };
  const { points } = await source.viewport({ signalId: 'a', graphType: 1 }, r, new AbortController().signal);
  assert.deepEqual(
    points.map((p) => [p.x, p.min, p.max, p.next]),
    [
      [-1, 3, 3, 3],
      [0, 3, 3, 3],
      [3, 7, 9, 9],
    ],
  );
  assert.deepEqual(source.fit({}), { start: 0, end: 100 });
  assert.deepEqual(source.transition({ time: 5, signalId: 'a', mode: 'next' }), { time: 10 });
  assert.equal(source.cursor({ time: 10, signalId: 'a' }).value, 9);
  assert.equal(source.inspect({ streamId: 's', time: 4 }).size, 8);
  assert.equal(source.inspect({ streamId: 's', time: -1 }), null);
  assert.deepEqual(source.navigate({ time: 10, mode: 'previous' }), { time: 0 });
  assert.deepEqual(source.ranges(7, r), [{ x1: 3, x2: 4, what: 0x10 }]);
  assert.deepEqual(source.ranges(2, r), [{ x1: 3, x2: 4, what: 2 }]);
  source.saveSelection({ streamId: 's', visible: false });
  assert.deepEqual(source.ranges(7, r), []);
  assert.equal(source.fit({}), null);
});

test('browser backend posts ordinary control messages and transferable viewport blocks', async () => {
  const output = [];
  const scope = { postMessage: (message, transfer) => output.push({ message, transfer }) };
  attach(scope);
  const send = (data) => scope.onmessage({ data });
  await send({ type: 'init', capture: capture() });
  await send({ type: 'register', version: '1.0' });
  assert.equal(output[0].message.type, 'registered');
  await send({
    type: 'viewport',
    version: '1.0',
    sessionId: 1,
    sourceId: 'capture',
    requestId: 11,
    viewportRevision: 2,
    t0: 0,
    dt: 1,
    width: 10,
    start: 0,
    end: 10,
    rangeScopeIds: [7],
    traces: [
      { traceId: 9, signalId: 'a', height: 50, graphType: 1, scale: { mode: 'auto' } },
      { traceId: 10, signalId: 'missing', height: 50, graphType: 1, scale: { mode: 'auto' } },
    ],
  });
  const blocks = output.filter((o) => o.message instanceof ArrayBuffer);
  assert.equal(blocks.length, 2);
  assert.ok(
    blocks.every((o) => o.transfer[0] === o.message && new DataView(o.message).getUint32(16, true) === 11),
  );
  assert.ok(
    output.some(
      (o) =>
        o.message.type === 'viewportError' && o.message.targetId === 10 && o.message.code === 'unknownTarget',
    ),
  );
});

test('report media calls distinguish recorded PCM read errors, silent gaps and end of stream', async () => {
  const { Viewer } = require('../../../../packages/viewer-ui/viewer');
  const input = capture();
  const format = { channels: 1, bitDepth: 16, sampleRate: 1000, format: 'pcm' };
  input.catalogue.unit = 'ms';
  input.catalogue.streams = [{ id: 's', kind: 'audio', start: 0, end: 10, audio: format }];
  input.streams[0].kind = 'audio';
  input.streams[0].blocks = [
    { time: 0, end: 5, size: 10, audio: { start: 0, end: 5, src: 'data:audio/wav;base64,AAAA' } },
  ];
  const scope = { postMessage() {} };
  attach(scope);
  await scope.onmessage({ data: { type: 'init', capture: input } });
  await scope.onmessage({ data: { type: 'register', version: '1.0' } });
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    sessionId: 1, nextId: 0, pending: new Map(),
    send(data) { return scope.onmessage({ data }); },
  });
  scope.postMessage = message => viewer.message(message);
  const media = (time, end) => viewer.call('media', { streamId: 's', action: 'audio', time, end });
  await assert.rejects(media(0, 5), { code: 'readFailed' });
  const gap = await media(5, 10);
  assert.deepEqual([gap.start, gap.end], [5, 10]);
  assert.equal(await media(10, 11), null);
  await assert.rejects(viewer.call('media', { streamId: 'missing', action: 'audio', time: 0 }), { code: 'unknownTarget' });
  await assert.rejects(viewer.call('unavailableOperation'), { code: 'unsupportedFormat' });
});

test('offline seeks acknowledge the same position as the playback event and preserve the playing stream', async () => {
  const messages = [];
  const scope = { postMessage: (message) => messages.push(message) };
  attach(scope);
  const send = (data) => scope.onmessage({ data });
  await send({ type: 'init', capture: capture() });
  await send({ type: 'register', version: '1.0' });
  let requestId = 0;
  async function control(method, params, time, playing) {
    messages.length = 0;
    await send({ type: 'call', sessionId: 1, requestId: ++requestId, method, params });
    const state = { streamId: 's', rate: 2, time, playing };
    assert.deepEqual(messages, [
      { type: 'playback', sessionId: 1, ...state },
      { type: 'result', sessionId: 1, requestId, result: state },
    ]);
  }
  await control('play', { streamId: 's', rate: 2, time: 80, start: 20, end: 100 }, 80, true);
  await control('seek', { time: 20, playing: true }, 20, true);
  await control('seek', { time: 75, playing: true }, 75, true);
  await control('seek', { time: 100, playing: true }, 100, false);
  await control('seek', { time: 35, playing: true }, 35, true);
  await control('seek', { time: 5, playing: true }, 5, false);
  await control('seek', { time: 50, playing: true }, 50, true);
  await control('seek', { time: 110, playing: true }, 110, false);
  await control('seek', { time: 45 }, 45, false);
  await control('play', { streamId: 's', rate: 2, time: 40, start: 20, end: 100 }, 40, true);
  await control('seek', { time: 5 }, 20, true);
  await control('seek', { time: 110 }, 100, false);
});

test('exported comparison rasters share Y limits across requested signals and keep independent scopes', async () => {
  const c = capture(),
    data = c.streams[0];
  data.sharedYScale = true;
  const f = { ...data.signals[0], id: 'b', rangeScopeIds: [3], samples: [{ time: 0, value: 100 }, { time: 12, value: 100 }] };
  data.signals.push(f);
  c.catalogue.signals.push(f);
  c.catalogue.rangeScopes.push({ id: 3, scope: 'stream', streamId: 's' });
  data.quality[0].rangeScopeId = 2;
  const source = new ReportSource(c),
    trace = (id) => ({ signalId: id, graphType: 1, scale: { mode: 'auto' } });
  const req = { t0: 4, start: 4, end: 12, dt: 2, width: 4, traces: [trace('a'), trace('b')] };
  const ctx = { signal: new AbortController().signal };
  for (const t of req.traces) {
    const { yMin, yMax } = await source.viewport(t, req, ctx);
    assert.deepEqual([yMin, yMax], [3, 100]);
  }
  const soloRequest = { ...req, traces: [req.traces[0]] };
  const { yMin, yMax } = await source.viewport(soloRequest.traces[0], soloRequest, ctx);
  assert.deepEqual([yMin, yMax], [3, 9]);
  assert.deepEqual(source.ranges(3, req), []);
  assert.equal(source.ranges(2, req).length, 1);
});

test('offline worker accepts the same negotiated timeline input as a desktop session', async () => {
  const { uiEvent } = require('../../../../packages/viewer-ui/ui-events');
  const sent = [], inputs = [];
  const scope = { postMessage: message => sent.push(message) };
  attach(scope, { onViewerInput: (name, params, ctx) => inputs.push([name, params, ctx.sessionId]) });
  const send = data => scope.onmessage({ data });
  await send({ type: 'init', capture: capture() });
  await send({ type: 'register', version: '1.0', uiEventVersion: 1 });
  const hello = sent.pop();
  assert.equal(hello.uiEventVersion, 1);
  const params = { phase: 'move', pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
    anchor: 0.2, time: 10, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false };
  await send(uiEvent(hello.sessionId + 1, 'pointer', params));
  await send(uiEvent(hello.sessionId, 'pointer', { ...params, time: null }));
  await send(uiEvent(hello.sessionId, 'pointer', params));
  assert.deepEqual(inputs, [['pointer', params, hello.sessionId]]);
  assert.deepEqual(sent, []);
});

test('offline flow control waits for the input observer and keeps the last move while serving cursor reads',
  { timeout: 2000 }, async () => {
    const { MessageChannel } = require('node:worker_threads');
    const { SessionEvents, uiEvent } = require('../../../../packages/viewer-ui/ui-events');
    const { port1: gui, port2: worker } = new MessageChannel();
    const release = Promise.withResolvers(), entered = Promise.withResolvers();
    const registered = Promise.withResolvers(), result = Promise.withResolvers(), finished = Promise.withResolvers();
    const inputs = [], deliveries = [], receipts = [];
    try {
      attach(worker, { onViewerInput(name, params) {
        inputs.push(params.time);
        if (inputs.length === 1) {
          entered.resolve();
          return release.promise;
        }
      } });
      let events;
      gui.onmessage = ({ data }) => {
        if (data.type === 'registered') registered.resolve(data);
        else if (data.type === 'result') result.resolve(data.result);
        else if (data.type === 'eventAck') {
          receipts.push(data.deliveryId);
          events.receive(data);
          if (receipts.length === 2) finished.resolve();
        }
      };
      gui.postMessage({ type: 'init', capture: capture() });
      gui.postMessage({ type: 'register', version: '1.0', uiEventVersion: 1, eventFlow: 1 });
      const { sessionId, eventFlow } = await registered.promise;
      assert.equal(eventFlow, 1);
      events = new SessionEvents({ sessionId, direction: 'toGui', flow: eventFlow,
        write: message => { deliveries.push(message.deliveryId); gui.postMessage(message); },
        handle() {}, onError: error => assert.fail(error) });
      const move = time => events.send(uiEvent(sessionId, 'pointer', {
        phase: 'move', pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
        anchor: 0.2, time, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false,
      }));
      move(0);
      await entered.promise;
      for (let time = 1; time <= 1000; time++) move(time);
      gui.postMessage({ type: 'call', sessionId, requestId: 1, method: 'cursor', params: { signalId: 'a', time: 10 } });
      assert.equal((await result.promise).value, 9);
      assert.deepEqual(inputs, [0]);
      assert.deepEqual(deliveries, [1]);
      assert.deepEqual(receipts, []);
      release.resolve();
      await finished.promise;
      assert.deepEqual(inputs, [0, 1000]);
      assert.deepEqual(deliveries, [1, 2]);
      assert.deepEqual(receipts, [1, 2]);
    } finally {
      gui.close();
      worker.close();
    }
  });
