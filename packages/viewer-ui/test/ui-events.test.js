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
const { SessionEvents, uiEvent } = require('../ui-events');

const ack = deliveryId => ({ type: 'eventAck', version: '1.0', sessionId: 7, deliveryId });
const event = (name, params) => uiEvent(7, name, params);

function endpoint(direction, handle = () => {}, flow = 1) {
  const wire = [], errors = [];
  const channel = new SessionEvents({
    sessionId: 7, direction, flow, handle,
    write: message => wire.push(message),
    onError: error => errors.push(error.message),
  });
  return { channel, wire, errors };
}

test('only one event reaches the wire while its receiver is busy and survivors follow last arrival order', () => {
  const { channel, wire } = endpoint('toGui');
  channel.send(event('ready'));
  for (let i = 0; i < 1000; i++) channel.send(event('viewState', { cursor: i }));
  channel.send(event('openMedia', { streamId: 'cam', mode: 'image', time: 42 }));
  channel.send(event('viewState', { span: 20 }));
  assert.equal(wire.length, 1);

  for (const ignored of [{ ...ack(1), sessionId: 8 }, ack(99), { ...ack(1), version: '2.0' }, ack(0)])
    channel.receive(ignored);
  assert.equal(wire.length, 1);
  channel.receive(ack(1));
  channel.receive(ack(1));
  assert.equal(wire.length, 2);
  assert.equal(wire[1].name, 'openMedia');
  channel.receive(ack(2));
  assert.deepEqual(wire[2], { ...event('viewState', { cursor: 999, span: 20 }), deliveryId: 3 });

  channel.send(event('ready'));
  channel.close();
  channel.receive(ack(3));
  assert.equal(wire.length, 3);
  assert.equal(channel.send(event('ready')), false);
});

test('separate gestures and streams survive and merged view state respects intervening visibility choices', () => {
  const { channel, wire } = endpoint('toGui');
  channel.send(event('ready'));
  const pointer = (pointerId, phase, time) => event('pointer', {
    pointerId, phase, time, pointerType: 'mouse', button: 0, buttons: 0, anchor: 0,
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
  });
  channel.send(pointer(1, 'move', 1));
  channel.send(pointer(2, 'move', 2));
  channel.send(pointer(1, 'move', 3));
  channel.send(pointer(1, 'up', 4));
  channel.send(event('viewState', { cursor: 1, signals: { a: true } }));
  channel.send(event('panelChoices', { streams: { s: true }, signals: { a: false } }));
  channel.send(event('viewState', { span: 3 }));
  channel.send(event('mediaTime', { streamId: 'a', time: 4, playing: false, seek: true }));
  channel.send(event('mediaTime', { streamId: 'b', time: 7, playing: false }));
  channel.send(event('mediaTime', { streamId: 'a', time: 8, playing: true }));
  for (let i = 1; i <= 7; i++) channel.receive(ack(i));

  const gestures = [pointer(2, 'move', 2), pointer(1, 'move', 3), pointer(1, 'up', 4)];
  assert.deepEqual(wire.slice(1, 4).map(m => m.params), gestures.map(m => m.params));
  assert.equal(wire[4].name, 'panelChoices');
  assert.deepEqual(wire[5].params, { cursor: 1, signals: { a: false }, streams: { s: true }, span: 3 });
  assert.equal(wire[6].params.streamId, 'b');
  assert.deepEqual(wire[7].params, { streamId: 'a', time: 8, playing: true, seek: true });
});

test('pending data revisions inherit the last explicit range until a new catalogue arrives', () => {
  const { channel, wire } = endpoint('toWorker');
  const send = (type, fields) => channel.send({ type, sessionId: 7, ...fields });
  send('playback', { time: 0 });
  send('data', { range: { start: 0, end: 10 }, dataRevision: 2 });
  send('data', { dataRevision: 3 });
  channel.receive(ack(1));
  assert.deepEqual(wire[1].range, { start: 0, end: 10 });
  assert.equal(wire[1].dataRevision, 3);
  send('data', { range: { start: 5, end: 10 }, dataRevision: 4 });
  send('catalogue', { catalogue: { range: null } });
  send('data', { dataRevision: 5 });
  channel.receive(ack(2));
  channel.receive(ack(3));
  assert.equal(wire[2].type, 'catalogue');
  assert.equal(wire[3].range, undefined);
  assert.equal(wire[3].dataRevision, 5);
});

test('receiver acknowledges completion, ignores invalid input and keeps RPC replies independent', async () => {
  const gate = Promise.withResolvers(), handled = [];
  const { channel, wire, errors } = endpoint('toWorker', message => {
    handled.push(message);
    return gate.promise;
  });
  const receive = (name, deliveryId) => channel.receive({ ...event(name), deliveryId });
  receive('ready', 1);
  assert.equal(handled.length, 1);
  assert.deepEqual(wire, []);
  assert.equal(channel.receive({ type: 'result', sessionId: 7, requestId: 1, result: 3 }), false);
  gate.reject(Error('handler failed'));
  await Promise.resolve();
  assert.deepEqual(errors, ['handler failed']);
  assert.deepEqual(wire, [ack(1)]);
  receive('ready', 1);
  receive('ready', 3);
  assert.equal(handled.length, 1);
  assert.equal(wire.length, 1);
  receive('unknown', 2);
  assert.equal(handled.length, 1);
  assert.deepEqual(wire[1], ack(2));
  channel.receive({ ...event('ready'), sessionId: 8, deliveryId: 3 });
  assert.equal(wire.length, 2);
});

test('legacy senders are coalesced at the receiver and retiring it discards pending work', async () => {
  const handled = [], first = Promise.withResolvers(), last = Promise.withResolvers();
  const { channel, wire } = endpoint('toWorker', message => {
    handled.push(message.params.cursor);
    return handled.length === 1 ? first.promise : last.promise;
  }, 0);
  for (let cursor = 0; cursor <= 100; cursor++) channel.receive(event('viewState', { cursor }));
  assert.deepEqual(handled, [0]);
  first.resolve();
  await Promise.resolve();
  assert.deepEqual(handled, [0, 100]);
  channel.receive(event('viewState', { cursor: 101 }));
  channel.close();
  last.resolve();
  await Promise.resolve();
  assert.deepEqual(handled, [0, 100]);
  assert.deepEqual(wire, []);
});
