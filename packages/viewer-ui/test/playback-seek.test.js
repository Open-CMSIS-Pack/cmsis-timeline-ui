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
const { Viewer } = require('../viewer');

const turn = () => new Promise(setImmediate);
const camera = { id: 'camera', kind: 'image', start: 10, end: 30 };
function state(stream, time, playing = true, rate = 1) {
  return { streamId: stream.id, time, playing, rate };
}
function fixture(stream = camera) {
  const pending = [], messages = [];
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    start: 0, span: 100, marker: 12, unit: 's', sessionId: 7,
    catalogue: { streams: [stream] }, panels: new Map(), floatStreams: new Set(['camera']),
    details: new Map(), detailJobs: new Map(), inspectGen: 0,
    post(type, data) { messages.push({ type, ...data }); },
    call(method, params) {
      return new Promise((resolve) => pending.push({ method, params, resolve }));
    },
    inspect() { this.inspectGen++; },
    queueDraw() {}, statusLayout() {}, updateDetail() {}, setStatus: assert.fail,
  });
  async function request(method, params) {
    await turn();
    const rpc = pending.shift();
    assert.equal(rpc?.method, method);
    assert.deepEqual(rpc.params, params);
    return rpc.resolve;
  }
  return { viewer, pending, messages, request };
}

test('in-play marker seeks take priority over old ticks and command replies; the selected time can leave the stream', async () => {
  const { viewer, request, messages, pending } = fixture();
  const starting = viewer.togglePlayback(camera);
  (await request('play', { streamId: 'camera', start: 10, end: 30, time: 12 }))(state(camera, 12));
  await starting;
  const first = viewer.setMarker(26);
  const ack1 = await request('seek', { time: 26, playing: true });
  const second = viewer.setMarker(14);
  const ack2 = await request('seek', { time: 14, playing: true });
  viewer.playback(state(camera, 30, false));
  ack1(state(camera, 26));
  await first;
  assert.equal(viewer.marker, 14);
  ack2(state(camera, 14));
  await second;
  viewer.playback(state(camera, 15));
  assert.equal(viewer.marker, 15);
  assert.deepEqual(messages.filter((m) => m.seek).map((m) => m.time), [26, 14]);

  const outside = viewer.setMarker(45);
  (await request('seek', { time: 45, playing: true }))(state(camera, 45, false));
  await outside;
  assert.equal(viewer.marker, 45);
  assert.equal(viewer.player.playing, false);
  viewer.setMarker(3);
  assert.equal(viewer.marker, 3);
  assert.equal(pending.length, 0);
});

test('a click supersedes the initial Play while the range is pending; pausing keeps that cursor', async () => {
  const stream = { id: 'camera', kind: 'image' };
  const { viewer, request, pending } = fixture(stream);
  const starting = viewer.togglePlayback(stream);
  const range = await request('fit', { streamIds: ['camera'] });
  const jumping = viewer.setMarker(25);
  range({ start: 10, end: 30 });
  const play = await request('play', { streamId: 'camera', start: 10, end: 30, time: 25 });
  const pausing = viewer.togglePlayback(stream);
  const pause = await request('seek', { time: 25, playing: false });
  play(state(stream, 25));
  viewer.setMarker(20);
  pause(state(stream, 25, false));
  await Promise.all([starting, jumping, pausing]);
  assert.equal(viewer.marker, 20);
  assert.equal(viewer.player.playing, false);
  assert.equal(pending.length, 0);
});

test('pause before the first Play RPC keeps the selected marker even on a new backend clock', async () => {
  const stream = { id: 'camera', kind: 'image' };
  const { viewer, request, pending } = fixture(stream);
  const start = viewer.togglePlayback(stream);
  const range = await request('fit', { streamIds: ['camera'] });
  const pause = viewer.togglePlayback(stream);
  (await request('seek', { time: 12, playing: false }))(state(stream, 12, false));
  range({ start: 10, end: 30 });
  await Promise.all([start, pause]);
  assert.equal(viewer.marker, 12);
  assert.equal(pending.length, 0);
});

test('an old inspection of the same SDS block cannot repaint the frame after an explicit cursor jump', async () => {
  const { viewer, request } = fixture();
  viewer.player = state(camera, 12);
  viewer.panels.set('camera', { st: camera, previewSize: { width: 20, height: 15 } });
  viewer.queueInspection('camera', 12, 0);
  const old = await request('inspect', { streamId: 'camera', time: 12, previewSize: { width: 20, height: 15 } });
  viewer.setMarker(15);
  viewer.queueInspection('camera', 15, viewer.inspectGen);
  old({ time: 10, end: 30, image: { time: 12 } });
  const fresh = await request('inspect', { streamId: 'camera', time: 15, previewSize: { width: 20, height: 15 } });
  assert.equal(viewer.details.size, 0);
  viewer.displayMarker(16, false);
  fresh({ time: 10, end: 30, image: { time: 15 } });
  await turn();
  assert.equal(viewer.details.get('camera').image.time, 15);
});

const wav = (start, end) => ({ src: 'data:audio/wav;base64,AA==', start, end });

function audioFixture(t, stream = { id: 'mic', kind: 'audio', start: 0, end: 1 }) {
  const { viewer, request, pending } = fixture(stream);
  const contexts = [], statuses = [];
  viewer.marker = 0;
  viewer.setStatus = message => statuses.push(message);
  class Context {
    currentTime = 1;
    nodes = [];
    decodes = 0;
    constructor() { contexts.push(this); }
    resume() { return Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
    async decodeAudioData() {
      this.decodes++;
      if (this.decodeError) throw this.decodeError;
      return { duration: 1 };
    }
    createBufferSource() {
      const node = { playbackRate: {}, connect() {}, disconnect() {}, start(...args) { this.started = args; } };
      this.nodes.push(node);
      return node;
    }
  }
  const original = global.AudioContext;
  global.AudioContext = Context;
  t.after(() => {
    viewer.resetPlayback();
    if (original) global.AudioContext = original;
    else delete global.AudioContext;
  });
  const media = time => request('media', {
    streamId: stream.id, time, action: 'audio', end: Math.min(time + 1, stream.end),
  });
  async function play(time = 0, rate = 1) {
    const start = viewer.togglePlayback(stream, 'play', time);
    (await media(time))(wav(time, Math.min(time + 1, stream.end)));
    (await request('play', { streamId: stream.id, start: stream.start, time, end: stream.end }))(state(stream, time, true, rate));
    await start;
  }
  return { stream, viewer, request, pending, contexts, statuses, media, play };
}

test('audio seek discards queued samples, decodes at the new time and schedules only the latest output at the clock rate', async (t) => {
  const { stream, viewer, request, pending, contexts, media, play, statuses } = audioFixture(t);
  await play();
  assert.equal(contexts[0].nodes.length, 1);
  const first = viewer.setMarker(0.2);
  const obsolete = await media(0.2);
  const second = viewer.setMarker(0.6);
  assert.ok(contexts[0].closed && contexts[1].closed);
  (await media(0.6))(wav(0.6, 1));
  (await request('seek', { time: 0.6, playing: true }))(state(stream, 0.65, true, 2));
  obsolete(wav(0.2, 1));
  await Promise.all([first, second]);
  assert.equal(contexts[1].nodes.length, 0);
  const [node] = contexts[2].nodes;
  assert.equal(node.playbackRate.value, 2);
  assert.ok(Math.abs(node.started[1] - 0.05) < 1e-8);
  const end = viewer.setMarker(1);
  (await request('seek', { time: 1, playing: true }))(state(stream, 1, false));
  await end;
  assert.ok(contexts[2].closed);
  assert.equal(contexts.length, 3);
  assert.equal(pending.length, 0);
  assert.deepEqual(statuses, []);
});

test('empty first audio reads hold the requested marker on Play and on an active Seek', async (t) => {
  const { stream, viewer, pending, request, contexts, statuses, media, play } = audioFixture(t);
  const hold = async (command, target) => {
    (await media(target))(null);
    (await request('seek', { time: target, playing: false }))(state(stream, target, false));
    await command;
    assert.equal(viewer.marker, target);
    assert.equal(viewer.player.playing, false);
    const context = contexts.at(-1);
    assert.ok(context.closed);
    assert.equal(context.decodes, 0);
    assert.equal(context.nodes.length, 0);
    assert.equal(pending.length, 0);
    assert.deepEqual(statuses, []);
  };
  await hold(viewer.togglePlayback(stream, 'play', 0.25), 0.25);
  await play();
  await hold(viewer.setMarker(0.75), 0.75);
});

test('empty audio ranges hold the requested time without asking for a WAV', async (t) => {
  for (const [name, bounds] of [['unknown bounds and empty Fit', {}], ['zero-length extent', { start: 2, end: 2 }]]) {
    await t.test(name, async (t) => {
      const { stream, viewer, pending, request, contexts, statuses } = audioFixture(t, { id: 'mic', kind: 'audio', ...bounds });
      const playing = viewer.togglePlayback(stream, 'play', 5);
      if (stream.start === undefined) (await request('fit', { streamIds: [stream.id] }))(null);
      (await request('seek', { time: 5, playing: false }))(state(stream, 5, false));
      await playing;
      assert.equal(viewer.marker, 5);
      assert.equal(viewer.player.playing, false);
      assert.ok(contexts.every(context => context.closed && context.decodes === 0 && !context.nodes.length));
      assert.equal(pending.length, 0);
      assert.deepEqual(statuses, []);
    });
  }
});

test('a null lookahead drains both scheduled buffers at their playback rate before holding at the accepted end', async (t) => {
  const { stream, viewer, pending, request, contexts, statuses, media, play } =
    audioFixture(t, { id: 'mic', kind: 'audio', start: 0, end: 4 });
  await play(0, 2);
  (await media(1))(wav(1, 1.5));
  (await media(1.5))(null);
  await turn();
  const [ctx] = contexts;
  assert.equal(ctx.decodes, 2);
  assert.equal(ctx.nodes.length, 2);
  assert.deepEqual(ctx.nodes.map(node => node.playbackRate.value), [2, 2]);
  assert.deepEqual(ctx.nodes.map(node => node.started), [[1, 0, 1], [1.5, 0, 0.5]]);
  assert.equal(pending.length, 0);
  assert.ok(viewer.player.playing && !ctx.closed);
  ctx.currentTime = 1.5;
  ctx.nodes[0].onended();
  await turn();
  assert.equal(pending.length, 0);
  assert.ok(viewer.player.playing && !ctx.closed);
  viewer.playback(state(stream, 1.53));
  assert.equal(viewer.marker, 1.5);
  viewer.playback(state(stream, stream.end, false));
  assert.equal(viewer.marker, 1.5);
  assert.ok(viewer.player.playing && !ctx.closed);
  ctx.currentTime = 1.75;
  ctx.nodes[1].onended();
  (await request('seek', { time: 1.5, playing: false }))(state(stream, 1.5, false));
  await turn();
  assert.ok(ctx.closed);
  assert.equal(viewer.marker, 1.5);
  assert.equal(viewer.player.playing, false);
  assert.equal(pending.length, 0);
  assert.deepEqual(statuses, []);
});

test('a null lookahead after the last node ended holds immediately at its accepted end', async (t) => {
  const { stream, viewer, pending, request, contexts, statuses, media, play } =
    audioFixture(t, { id: 'mic', kind: 'audio', start: 0, end: 3 });
  await play();
  const refill = await media(1);
  const [ctx] = contexts;
  ctx.currentTime = 2;
  ctx.nodes[0].onended();
  assert.equal(pending.length, 0);
  refill(null);
  (await request('seek', { time: 1, playing: false }))(state(stream, 1, false));
  await turn();
  assert.equal(viewer.marker, 1);
  assert.equal(viewer.player.playing, false);
  assert.equal(pending.length, 0);
  assert.deepEqual(statuses, []);
});

test('old null reads and completion handlers cannot stop a later output on the same audio stream', async (t) => {
  const { stream, viewer, pending, request, contexts, statuses, media, play } =
    audioFixture(t, { id: 'mic', kind: 'audio', start: 0, end: 5 });
  await play();
  const firstRefill = await media(1);
  const seek = async (time) => {
    const command = viewer.setMarker(time);
    (await media(time))(wav(time, time + 1));
    (await request('seek', { time, playing: true }))(state(stream, time));
    await command;
  };
  await seek(2);
  (await media(3))(null);
  await turn();
  const oldEnded = contexts[1].nodes[0].onended;
  await seek(4);
  firstRefill(null);
  oldEnded();
  await turn();
  assert.equal(viewer.marker, 4);
  assert.ok(viewer.player.playing && !contexts[2].closed);
  assert.equal(pending.length, 0);
  assert.deepEqual(statuses, []);
});

test('a malformed media result and a decoder failure still report an audio error', async (t) => {
  for (const failure of ['malformed result', 'decode failure']) {
    await t.test(failure, async (t) => {
      const { stream, viewer, pending, request, contexts, statuses, media } = audioFixture(t);
      const command = viewer.togglePlayback(stream, 'play', 0);
      const accept = await media(0);
      const [ctx] = contexts;
      ctx.decodeError = new Error('PCM decoder failed');
      accept(failure === 'decode failure' ? wav(0, 1) : {});
      (await request('pause', undefined))(state(stream, 0, false));
      await command;
      assert.equal(statuses.length, 1);
      assert.equal(typeof statuses[0], 'string');
      assert.ok(statuses[0].length > 0);
      if (failure === 'decode failure') assert.match(statuses[0], /PCM decoder failed/);
      assert.equal(ctx.decodes, failure === 'decode failure' ? 1 : 0);
      assert.ok(ctx.closed);
      assert.equal(pending.length, 0);
    });
  }
});

test('low-rate PCM keeps playback duration when the decoder needs an 8 kHz header', async t => {
  const { stream, viewer, request, contexts, media } = audioFixture(t);
  const bytes = Buffer.alloc(2044);
  bytes.write('RIFF');
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt32LE(1000, 24);
  bytes.writeUInt16LE(2, 32);
  const start = viewer.togglePlayback(stream, 'play', 0);
  (await media(0))({ src: 'data:audio/wav;base64,' + bytes.toString('base64'), start: 0, end: 1 });
  (await request('play', { streamId: stream.id, start: 0, time: 0, end: 1 }))(state(stream, 0));
  await start;
  const [node] = contexts[0].nodes;
  assert.equal(node.playbackRate.value, 0.125);
  assert.deepEqual(node.started, [1, 0, 0.125]);
  assert.equal(bytes.readUInt32LE(24), 1000);
});
