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
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { createRequire } = require('node:module');
const { uiEvent } = require('../../../../packages/viewer-ui/ui-events');
const test = require('node:test');

test('a video window discards frames requested before a cursor seek and keeps up with ordinary ticks', () => {
  const img = {
    addEventListener(name, listener) { this[name] = listener; },
    removeAttribute() {
      delete this.src;
    },
  };
  const config = { endpoint: 'ws://example.invalid', mode: 'video', streamId: 'camera', time: 0 };
  const messages = [];
  let socket;
  const button = {};
  class TestSocket {
    constructor() {
      socket = this;
    }
    send(text) {
      messages.push(JSON.parse(text));
    }
  }
  runInNewContext(readFileSync(require.resolve('../media-client'), 'utf8'), {
    WebSocket: TestSocket,
    require: createRequire(require.resolve('../media-client')),
    document: {
      getElementById: () => ({ textContent: JSON.stringify(config) }),
      querySelector: (selector) => (selector === 'img' ? img : selector === 'button' ? button : {}),
    },
  });
  const reply = (message) => socket.onmessage({ data: JSON.stringify({ sessionId: 7, ...message }) });
  const clock = (time, seek = false) => reply(uiEvent(7, 'mediaTime', { streamId: 'camera', time, seek, playing: true }));
  const frame = (id, src) => reply({ type: 'result', requestId: id, result: { src } });
  socket.onopen();
  assert.equal(messages.shift().uiEventVersion, 1);
  reply({ type: 'registered', uiEventVersion: 1 });
  reply(uiEvent(8, 'mediaTime', { streamId: 'camera', time: 50, playing: true }));
  clock(8, true);
  clock(3, true);
  frame(messages[0].requestId, 'data:image/png;base64,AAAA');
  assert.equal(img.src, undefined);
  assert.deepEqual(messages.map((m) => m.params.time), [0, 3]);
  clock(3.1);
  frame(messages[1].requestId, 'data:image/png;base64,BBBB');
  assert.equal(img.src, 'data:image/png;base64,BBBB');
  assert.equal(messages[2].params.time, 3.1);
  img.load();
  button.onclick();
  assert.deepEqual(messages.slice(3), [
    uiEvent(7, 'mediaReady'),
    uiEvent(7, 'mediaControl', { streamId: 'camera', action: 'pause', time: 3.1 }),
  ]);
});
