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
const ui = require('../viewer');
const { snapCanvas, TimelineLane } = require('../viewer-objects');

test('GUI objects share the numeric GUI version and release only their own event listeners', () => {
  const host = new ui.ViewerObject(null, 'host');
  const a = new ui.TimelineRenderer(host, 'a');
  const b = new ui.TimelineRenderer(host, 'b');
  assert.equal(ui.GetApiVersion(), 0x0100);
  for (const object of [host, a, b]) {
    assert.equal(object.GetApiVersion(), ui.GetApiVersion());
    assert.equal(object.viewer, host);
  }
  assert.equal(a.signalId, a.id);
  const target = new EventTarget();
  const received = [];
  for (const owner of [a, b]) owner.listen(target, 'update', () => received.push(owner.id));
  a.dispose();
  a.dispose();
  target.dispatchEvent(new Event('update'));
  assert.deepEqual(received, ['b']);
  b.dispose();
});

test('legacy renderer registration forwards draw and disposal through a versioned renderer', () => {
  let retired = 0;
  class LegacyRenderer {
    #id;
    constructor(viewer, id) {
      this.#id = id;
      this.viewer = viewer;
    }
    draw(...args) { return [this.#id, this.viewer, ...args]; }
    dispose() { retired++; }
  }
  const viewer = Object.create(ui.Viewer.prototype);
  viewer.names = new Map([[42, 'Legacy']]);
  ui.registerRenderer('Legacy', LegacyRenderer, () => ({}));
  const Renderer = viewer.rendererType({ graphType: 42 });
  const renderer = new Renderer(viewer, 'signal');
  assert.ok(renderer instanceof ui.TimelineRenderer);
  assert.equal(renderer.GetApiVersion(), 256);
  const args = [{}, {}, 640, 48, {}, {}];
  assert.deepEqual(renderer.draw(...args), ['signal', viewer, ...args]);
  renderer.dispose();
  renderer.dispose();
  assert.equal(retired, 1);
});

test('each repaint clears the exact backing bitmap at fractional display scales', t => {
  globalThis.window = { devicePixelRatio: 1.25 };
  t.after(() => { delete globalThis.window; });
  let scaleX, scaleY, cleared;
  const ctx = {
    setTransform(a, b, c, d) { scaleX = a; scaleY = d; },
    clearRect(x, y, w, h) { cleared = [x * scaleX, y * scaleY, w * scaleX, h * scaleY]; },
  };
  const canvas = { clientWidth: 101, clientHeight: 75, getContext: () => ctx };
  for (const dpr of [1.25, 1.25, 1.5, 2]) {
    window.devicePixelRatio = dpr;
    cleared = undefined;
    const { w, h } = snapCanvas(canvas);
    assert.deepEqual([w, h], [101, 75]);
    assert.deepEqual([canvas.width, canvas.height], [Math.round(w * dpr), Math.round(h * dpr)]);
    assert.deepEqual(cleared, [0, 0, canvas.width, canvas.height]);
    assert.deepEqual([scaleX, scaleY], [dpr, dpr]);
  }
});

test('each group draws its own selected timeslot behind its signals', t => {
  globalThis.window = { devicePixelRatio: 1 };
  t.after(() => { delete globalThis.window; });
  const slot = { scopeId: 4, time: 8, end: 16 };
  const palette = { text: '#333333' };
  const viewer = {
    start: 10, timeSlotHighlights: new Map([['comparison', slot]]),
    layerEnabled: () => false, trackRanges: () => [], trackWantsTimeSlots: () => false,
    blocks: new Map([['a', {}]]), renderers: new Map(), drawCursors() {},
  };
  viewer.renderers.set('a', {
    draw(ctx) {
      ctx.fillStyle = '#17b890';
      ctx.fillRect(1, 2, 3, 1);
    },
  });
  function paint(streamId, timeSlotScopeId, kind) {
    const fills = [], stack = [];
    const ctx = {
      globalAlpha: 1,
      save() { stack.push([this.fillStyle, this.globalAlpha]); },
      restore() { [this.fillStyle, this.globalAlpha] = stack.pop(); },
      setTransform() {}, clearRect() {}, strokeRect() {},
      fillRect(...bounds) { fills.push([this.fillStyle, this.globalAlpha, ...bounds]); },
    };
    const lane = Object.assign(Object.create(TimelineLane.prototype), {
      viewer, st: { id: streamId, kind }, timeSlotScopeId, ids: timeSlotScopeId == null ? ['a'] : [],
      canvas: { clientWidth: 20, clientHeight: 12, getContext: () => ctx },
    });
    lane.draw(palette, [], 2);
    return fills;
  }

  const signal = ['#17b890', 1, 1, 2, 3, 1];
  const background = (x, width) => [palette.text, 0.22, x, 0, width, 12];
  assert.deepEqual(paint('comparison'), [background(0, 3), signal]);
  assert.deepEqual(paint('comparison', 4), [background(0, 3)]);
  assert.deepEqual(paint('comparison', 5), []);
  assert.deepEqual(paint('other'), [signal]);

  slot.time = slot.end = 20;
  assert.deepEqual(paint('comparison'), [background(4, 3), signal]);
  slot.end = 20.5;
  assert.deepEqual(paint('comparison'), [background(4, 3), signal]);
  slot.time = 44;
  slot.end = 60;
  assert.deepEqual(paint('comparison'), [background(17, 3), signal]);
  slot.time = slot.end = 50;
  assert.deepEqual(paint('comparison'), [signal]);
  delete slot.time;
  assert.deepEqual(paint('comparison'), [signal]);
  viewer.timeSlotHighlights.delete('comparison');
  assert.deepEqual(paint('comparison'), [signal]);
  assert.deepEqual(paint('comparison', 4), []);

  // Optional audio boxes use their inspection fill outside explicit slot selection.
  viewer.details = new Map([['audio', { time: 14, end: 18 }]]);
  viewer.trackRanges = () => [{ t0: 10, dt: 2, width: 20, ranges: [{ what: 23, x: 2, end: 4 }] }];
  viewer.trackWantsTimeSlots = () => true;
  viewer.drawRanges = ui.Viewer.prototype.drawRanges;
  const audio = () => paint('audio', undefined, 'audio');
  assert.equal(audio()[0][0], '#aaaaaa30');
  viewer.timeSlotHighlights.set('audio', { scopeId: 6, time: 14, end: 18 });
  assert.deepEqual(audio(), [background(2, 2), signal]);
  viewer.activeStream = 'comparison';
  viewer.activeTimeSlotScope = 4;
  viewer.timeSlotHighlights.set('comparison', { scopeId: 4, time: 18, end: 26 });
  assert.deepEqual(paint('comparison'), [background(4, 4), signal]);
  assert.deepEqual(audio(), [background(2, 2), signal]);
  viewer.timeSlotHighlights.delete('audio');
  assert.equal(audio()[0][0], '#aaaaaa30');
  assert.deepEqual(paint('comparison'), [background(4, 4), signal]);
  viewer.activeStream = 'audio';
  viewer.activeTimeSlotScope = 6;
  assert.deepEqual(audio(), [signal]);
});
