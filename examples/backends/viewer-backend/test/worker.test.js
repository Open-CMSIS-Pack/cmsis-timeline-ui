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
const { once } = require('node:events');
const ws = require('ws');
const { BackendController } = require('..');
const { ViewerSession } = require('../session');
const { SessionEvents, uiEvent } = require('../../../../packages/viewer-ui/ui-events');

function inbox(socket) {
  const messages = [];
  const waiters = [];
  socket.on('message', (buf, binary) => {
    const message = binary ? Buffer.from(buf) : JSON.parse(buf.toString());
    const i = waiters.findIndex((waiter) => waiter.matches(message));
    if (i < 0) messages.push(message);
    else waiters.splice(i, 1)[0].resolve(message);
  });
  return (matches) => {
    const i = messages.findIndex(matches);
    if (i >= 0) return Promise.resolve(messages.splice(i, 1)[0]);
    return new Promise((resolve) => waiters.push({ resolve, matches }));
  };
}

async function connect(binding, uiEventVersion, eventFlow) {
  const socket = new ws.WebSocket(binding.url);
  const next = inbox(socket);
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'register', version: '1.0', token: binding.token, uiEventVersion, eventFlow }));
  const hello = await next((m) => m.type === 'registered');
  return {
    socket,
    next,
    sessionId: hello.sessionId,
    uiEventVersion: hello.uiEventVersion,
    eventFlow: hello.eventFlow,
    catalogue: hello.catalogue,
    send: (msg) => socket.send(JSON.stringify({ ...msg, sessionId: hello.sessionId })),
  };
}

function request(id, ids) {
  return {
    type: 'viewport',
    version: '1.0',
    sourceId: 'test',
    requestId: id,
    viewportRevision: 1,
    t0: 0,
    dt: 1,
    width: 8,
    start: 0,
    end: 8,
    rangeScopeIds: [5],
    traces: ids.map((signalId, i) => ({
      traceId: i + 1,
      signalId,
      height: 50,
      graphType: 1,
      scale: { mode: 'auto' },
    })),
  };
}

test('the live Gyroscope viewer steps to exact block boundaries', { timeout: 6000 }, async (t) => {
  const controller = new BackendController({
    adapterPath: require.resolve('../../sds-backend'),
    sourceOptions: { path: require.resolve('../../../gyroscope/Gyroscope.0.sds') },
  });
  t.after(() => controller.dispose());
  const view = await connect(await controller.openView({ groupIds: ['Gyroscope'] }));
  const catalogue = view.catalogue.loading
    ? (await view.next(m => m.type === 'catalogue' && !m.catalogue.loading)).catalogue : view.catalogue;
  assert.ok(catalogue.capabilities.includes('timeSlot'));
  const scopeId = catalogue.rangeScopes.find(scope => scope.infoLane?.label === 'Info').id;
  view.send({ type: 'call', requestId: 1, method: 'timeSlot', params: { scopeId, time: 0, mode: 'next' } });
  const reply = await view.next(m => m.requestId === 1);
  assert.deepEqual(reply.result, { time: 125e6, end: 250e6 });
});

test('catalogue changes during a slow read trigger a single follow-up read of the latest state', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let reads = 0, latest = 0;
  const runtime = {
    sourceId: 'test', revision: 1, catalogueFor: (_, catalogue) => catalogue,
    source: { async catalogue() {
      const snapshot = { title: String(latest), signals: [], unit: 'ns' };
      if (++reads === 1) { entered.resolve(); await release.promise; }
      return snapshot;
    } },
  };
  const frames = [];
  const socket = { readyState: ws.WebSocket.OPEN, send: frame => frames.push(JSON.parse(frame)) };
  const session = new ViewerSession(runtime, {}, socket, 1, 1, 1);
  const registration = session.register();
  await entered.promise;
  for (let i = 1; i <= 1000; i++) {
    latest = i;
    session.catalogueChanged();
  }
  assert.equal(reads, 1);
  release.resolve();
  await registration;
  assert.equal(reads, 2);
  assert.deepEqual(frames.map(m => [m.type, m.catalogue.title, m.deliveryId]), [
    ['registered', '0', undefined], ['catalogue', '1000', 1],
  ]);
  await session.dispose();
});

test(
  'worker grants independent authenticated bindings, streams ready blocks and isolates catalogue changes',
  { timeout: 8000 },
  async (t) => {
    const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
    t.after(() => controller.dispose());
    const [va, vb] = await Promise.all([controller.openView(), controller.openView({ signalIds: ['b'] })]);
    assert.equal(va.url, vb.url);
    const [a, b] = await Promise.all([connect(va), connect(vb)]);
    assert.notEqual(a.sessionId, b.sessionId);
    assert.deepEqual(
      b.catalogue.signals.map((s) => s.id),
      ['b'],
    );
    assert.deepEqual(b.catalogue.graphTypes, [{ handle: 1, name: 'XyGraph', version: '1.0' }]);
    a.send(request(1, ['a', 'b']));
    const firstGraph = await a.next((m) => Buffer.isBuffer(m) && m[10] === 1);
    assert.equal(firstGraph.readUInt32LE(20), 2, 'ready second trace arrives before the slow first one');
    await controller.call('remove', { id: 'a' });
    const changed = await a.next((m) => m.type === 'catalogue');
    assert.deepEqual(
      changed.catalogue.signals.map((s) => s.id),
      ['b'],
    );
    const removed = await a.next((m) => m.type === 'viewportError');
    assert.equal(removed.targetId, 1);
    assert.equal(removed.code, 'unknownTarget');
    await controller.closeView(va.token);
    b.send(request(1, ['b']));
    assert.equal((await b.next((m) => Buffer.isBuffer(m) && m[10] === 1)).readUInt32LE(12), b.sessionId);
    b.send({ type: 'call', requestId: 10, method: 'cursor', params: { time: 2, signalId: 'b' } });
    assert.deepEqual((await b.next((m) => m.type === 'result' && m.requestId === 10)).result, {
      time: 2,
      signalId: 'b',
      value: 4,
    });
    b.send({ type: 'call', requestId: 11, method: 'play', params: { time: 0, start: 0, end: 1000000 } });
    assert.equal((await b.next((m) => m.type === 'playback' && !m.playing)).time, 1000000);
    // The old run can reach its end while the user's new position is in transit.
    b.send({ type: 'call', requestId: 12, method: 'seek', params: { time: 250000, playing: true } });
    const restarted = (await b.next((m) => m.type === 'result' && m.requestId === 12)).result;
    assert.equal(restarted.time, 250000);
    assert.equal(restarted.playing, true);
    assert.equal((await b.next((m) => m.type === 'playback' && !m.playing)).time, 1000000);
  },
);

test(
  'host cancellation reaches only its owner operation and group assignments keep live descendants',
  { timeout: 6000 },
  async (t) => {
    const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
    t.after(() => controller.dispose());
    const binding = await controller.openView({ groupIds: ['root'] });
    const view = await connect(binding);
    assert.equal(view.catalogue.signals.length, 2);
    const waitFor = (name) =>
      new Promise((resolve) => {
        const listener = (event) => {
          if (event === name) {
            controller.off('notification', listener);
            resolve();
          }
        };
        controller.on('notification', listener);
      });
    const abort = new AbortController();
    const started = waitFor('started');
    const call = controller.call('slow', {}, binding.token, { signal: abort.signal });
    await started;
    const cancelled = waitFor('cancelled');
    abort.abort();
    await assert.rejects(call, { name: 'AbortError' });
    await cancelled;
    await controller.assignTree(binding.token, { signalIds: ['a'] });
    assert.deepEqual(
      (await view.next((m) => m.type === 'catalogue')).catalogue.signals.map((s) => s.id),
      ['a'],
    );
    assert.deepEqual(await controller.call('fit', {}, binding.token), { start: 0, end: 100 });
    await assert.rejects(controller.call('exportCapture', {}, binding.token), { code: 'unsupportedFormat' });
  },
);

test('unregistered sockets cannot open a session', { timeout: 6000 }, async (t) => {
  const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
  t.after(() => controller.dispose());
  const { endpoint } = await controller.start();
  const socket = new ws.WebSocket(endpoint);
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'register', version: '1.0', token: 'invalid' }));
  const [code] = await once(socket, 'close');
  assert.equal(code, 1008);
});

test('UI events are negotiated, validated and routed to the current binding', { timeout: 6000 }, async t => {
  const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
  t.after(() => controller.dispose());
  const [binding, otherBinding] = await Promise.all([controller.openView(), controller.openView()]);
  const [first, other] = await Promise.all([connect(binding, 1), connect(otherBinding)]);
  assert.equal(first.uiEventVersion, 1);
  assert.equal(other.uiEventVersion, undefined);
  const zoom = { deltaX: 0, deltaY: -80, deltaMode: 0, anchor: 0.25, action: 'zoom',
    start: 3, span: 90, viewportRevision: 2, shiftKey: false, ctrlKey: false, altKey: false, metaKey: true };
  const hosted = [];
  const ready = new Promise(resolve => controller.onViewEvent(binding.token, (name, params) => {
    hosted.push({ name, params });
    if (name === 'ready') resolve();
  }));
  first.send(uiEvent(first.sessionId, 'wheel', zoom));
  first.send(uiEvent(first.sessionId, 'wheel', { ...zoom, anchor: 2 }));
  first.socket.send(JSON.stringify(uiEvent(other.sessionId, 'wheel', zoom)));
  first.send(uiEvent(first.sessionId, 'exportRequest', { format: 'csv' }));
  first.send(uiEvent(first.sessionId, 'toString'));
  first.send(uiEvent(first.sessionId, 'viewState', { unit: 'ns', start: 3, span: 90 }));
  first.send(uiEvent(first.sessionId, 'ready'));
  await ready;
  other.send(uiEvent(other.sessionId, 'wheel', zoom));
  other.send({ type: 'call', method: 'fit', requestId: 1, params: {} });
  await other.next(m => m.type === 'result');
  assert.deepEqual(await controller.call('readInputs'), [{ name: 'wheel', params: zoom, sessionId: first.sessionId }]);
  assert.deepEqual(hosted, [
    { name: 'viewState', params: { unit: 'ns', start: 3, span: 90 } }, { name: 'ready', params: {} },
  ]);
  assert.equal(await controller.sendViewEvent(otherBinding.token, 'exportRequest', { format: 'csv' }), false);
  assert.equal(await controller.sendViewEvent(binding.token, 'exportRequest', { format: 'unknown' }), false);
  const current = await connect(binding, 1);
  assert.notEqual(current.sessionId, first.sessionId);
  assert.equal(await controller.sendViewEvent(binding.token, 'exportRequest', { format: 'csv' }), true);
  assert.deepEqual(await current.next(m => m.type === 'uiEvent'), uiEvent(current.sessionId, 'exportRequest', { format: 'csv' }));
});

test('video controls reach only the linked parent and still images receive no clock ticks', { timeout: 6000 }, async t => {
  const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
  t.after(() => controller.dispose());
  const binding = await controller.openView({ signalIds: ['a'] });
  const parent = await connect(binding, 1);
  const open = (streamId, mode) => controller.openView({ media: { parentToken: binding.token, streamId, mode } });
  await assert.rejects(open('b', 'video'), /Unknown media/);
  const video = await open('a', 'video');
  const image = await open('a', 'image');
  const [player, still] = await Promise.all([connect(video, 1), connect(image, 1)]);
  const tick = { streamId: 'a', time: 4, playing: true };
  parent.send(uiEvent(parent.sessionId, 'mediaTime', tick));
  assert.deepEqual(await player.next(m => m.type === 'uiEvent'), uiEvent(player.sessionId, 'mediaTime', tick));
  const control = { streamId: 'a', time: 5, action: 'pause' };
  player.send(uiEvent(player.sessionId, 'mediaControl', { ...control, streamId: 'b' }));
  player.send(uiEvent(player.sessionId, 'mediaControl', control));
  assert.deepEqual(await parent.next(m => m.type === 'uiEvent'), uiEvent(parent.sessionId, 'mediaControl', control));
  still.send({ type: 'call', method: 'cursor', requestId: 1, params: { time: 0, signalId: 'a' } });
  const reply = await still.next(() => true);
  assert.equal(reply.code, 'unknownTarget');
  const closed = once(still.socket, 'close');
  await controller.closeView(binding.token);
  await closed;
});

test('blocked handlers in both WebSocket directions coalesce bursts while cursor, graphs and other sessions progress',
  { timeout: 8000 }, async t => {
    const controller = new BackendController({ adapterPath: require.resolve('../fixtures/source.cjs') });
    t.after(() => controller.dispose());
    const [binding, siblingBinding] = await Promise.all([controller.openView(), controller.openView()]);
    const [view, sibling] = await Promise.all([connect(binding, 1, 1), connect(siblingBinding, 1, 1)]);
    assert.equal(view.eventFlow, 1);
    const hostEntered = Promise.withResolvers();
    const releaseHost = Promise.withResolvers();
    const releaseGui = Promise.withResolvers();
    const guiEntered = Promise.withResolvers();
    const receivedLatest = Promise.withResolvers();
    const sent = [], received = [];
    controller.onViewEvent(binding.token, name => {
      if (name === 'ready') {
        hostEntered.resolve();
        return releaseHost.promise;
      }
    });
    const channel = new SessionEvents({
      sessionId: view.sessionId, direction: 'toGui', flow: view.eventFlow,
      write: message => {
        if (message.type === 'uiEvent') sent.push(message);
        view.send(message);
      },
      handle: message => {
        received.push(message);
        if (received.length === 1) {
          guiEntered.resolve();
          return releaseGui.promise;
        }
        if (message.name === 'addTagFile') receivedLatest.resolve();
      },
      onError: error => assert.fail(error),
    });
    view.socket.on('message', (buffer, binary) => {
      if (!binary) channel.receive(JSON.parse(buffer));
    });
    const offer = (name, params) => channel.send(uiEvent(view.sessionId, name, params));
    offer('ready');
    assert.equal(await controller.sendViewEvent(binding.token, 'exportRequest', { format: 'csv' }), true);
    await Promise.all([hostEntered.promise, guiEntered.promise]);

    const pointer = (phase, time) => ({ phase, time, pointerId: 1, pointerType: 'mouse', button: 0,
      buttons: 0, anchor: 0.25, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
    for (let time = 1; time <= 1000; time++) offer('pointer', pointer('move', time));
    offer('pointer', pointer('up', 1001));
    const commands = [];
    for (let i = 1; i <= 100; i++)
      commands.push(controller.sendViewEvent(binding.token, 'addTagFile', { streamId: String(i) }));
    assert.ok((await Promise.all(commands)).every(Boolean));
    const siblingReady = Promise.withResolvers();
    controller.onViewEvent(siblingBinding.token, siblingReady.resolve);
    sibling.send({ ...uiEvent(sibling.sessionId, 'ready'), deliveryId: 1 });
    await siblingReady.promise;
    assert.equal((await sibling.next(m => m.type === 'eventAck')).deliveryId, 1);
    view.send({ type: 'call', requestId: 10, method: 'cursor', params: { time: 6, signalId: 'b' } });
    view.send(request(11, ['b']));
    assert.equal((await view.next(m => m.type === 'result' && m.requestId === 10)).result.value, 12);
    assert.equal((await view.next(m => Buffer.isBuffer(m) && m[10] === 1)).readUInt32LE(16), 11);
    assert.deepEqual(await controller.call('readInputs'), []);
    assert.deepEqual(sent.map(m => m.name), ['ready']);
    assert.deepEqual(received.map(m => m.name), ['exportRequest']);

    releaseHost.resolve();
    await view.next(m => m.type === 'eventAck' && m.deliveryId === 3);
    const expected = [pointer('move', 1000), pointer('up', 1001)];
    assert.deepEqual(sent.slice(1).map(m => m.params), expected);
    assert.deepEqual((await controller.call('readInputs')).map(input => input.params), expected);
    releaseGui.resolve();
    await receivedLatest.promise;
    assert.deepEqual(received.map(m => [m.name, m.params]), [
      ['exportRequest', { format: 'csv' }], ['addTagFile', { streamId: '100' }],
    ]);
  });
