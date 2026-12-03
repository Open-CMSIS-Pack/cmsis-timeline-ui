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

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Viewer } = require('../viewer');
const { encodeRanges } = require('../../../examples/backends/viewer-backend/protocol');

function laneViewer(sharedYScale) {
  const st = { id: 'accel', sharedYScale };
  const ids = ['x', 'y', 'z'];
  const tracks = ids.map((id, i) => ({
    ids: [id],
    singleSignal: id,
    st,
    canvas: { clientHeight: 70 },
    el: {
      getBoundingClientRect: () => ({ top: i * 70, bottom: (i + 1) * 70 }),
      scrollIntoView() {},
    },
  }));
  const panel = { st, tracks, sharedScaleIds: sharedYScale ? ids : undefined };
  const sent = [];
  const view = Object.assign(Object.create(Viewer.prototype), {
    sourceId: 'source',
    sessionId: 1,
    nextId: 0,
    start: 0,
    span: 100,
    w: 100,
    revision: 1,
    signalMap: new Map(ids.map((id) => [id, { id, streamId: st.id, graphType: 1 }])),
    panels: new Map([[st.id, panel]]),
    tracks,
    names: new Map([[1, 'xy']]),
    scales: new Map(),
    scaleHistory: new Map(),
    activeSignals: new Map(),
    activeScopes: new Map(),
    requests: new Map(),
    signatures: new Map(),
    ranges: new Map(),
    queueDraw() {},
    scroll: { getBoundingClientRect: () => ({ top: 0, bottom: 210 }) },
    send(message) {
      sent.push(message);
    },
    geometry() {},
  });
  return { view, sent, panel };
}

test('an InfoLane keeps its range request when the last signal is unchecked', () => {
  const { view, sent } = laneViewer(false);
  const track = { ...view.tracks[0], info: true, ids: [], rangeScopeIds: [5] };
  view.tracks.push(track);
  view.signalMap.get('x').rangeScopeIds = [5];
  view.requestViewport(false);
  const first = sent[0];
  assert.equal(first.includeTimeSlots, true, 'the standalone row needs slots even with other overlays off');
  assert.deepEqual(first.rangeScopeIds, [5]);
  view.tracks = [track];
  view.requestViewport(false);
  assert.equal(sent.length, 1, 'unchecking signals leaves the in-flight range active');
  const boxes = [{ x1: 10, x2: 15, what: 23 }];
  view.binary(encodeRanges(first, 5, 1, boxes).buffer);
  assert.deepEqual(view.trackRanges(track)[0].ranges, [{ x: 10, end: 15, what: 23 }]);

  view.revision++;
  view.start = 5;
  view.requestViewport(false);
  const next = sent.at(-1);
  assert.deepEqual(next.traces, []);
  assert.deepEqual(next.rangeScopeIds, [5]);
  assert.equal(next.includeTimeSlots, true);
  assert.equal(view.trackRanges(track)[0].requestId, first.requestId, 'cached ranges can be reprojected');
  view.binary(encodeRanges(first, 5, 1, []).buffer);
  assert.equal(view.trackRanges(track)[0].ranges.length, 1, 'superseded replies leave the cached range intact');
  view.binary(encodeRanges(next, 5, 1, []).buffer);
  assert.deepEqual(view.trackRanges(track)[0].ranges, []);
  assert.equal(view.requests.size, 0);
});

test('an InfoLane requests time slots from signal scopes unless its filter excludes them', () => {
  const { view, sent } = laneViewer(false);
  const track = { ...view.tracks[0], info: true };
  view.tracks = [track];
  view.signalMap.get('x').rangeScopeIds = [5];

  view.requestViewport(false);
  assert.deepEqual(sent[0].rangeScopeIds, [5]);
  assert.equal(sent[0].includeTimeSlots, true);

  track.rangeTypes = new Set([0x13]);
  view.requestViewport(false);
  assert.deepEqual(sent.at(-1).rangeScopeIds, [5]);
  assert.equal(sent.at(-1).includeTimeSlots, false);
});

test('dedicated waveform IDs can be configured before registration and survive an absent signal', () => {
  const view = Object.assign(Object.create(Viewer.prototype), {
    options: {}, waveformRowIds: new Set(), signalMap: new Map(), opened: false,
    names: new Map([[23, 'xy']]), renderRows() {}, geometry() {}, inspect() {},
  });
  assert.equal(view.addWaveform('a'), true);
  assert.equal(view.addWaveform('a'), false);
  view.waveformRows.pop();
  assert.deepEqual(view.waveformRows, ['a']);
  view.opened = true;
  view.signalMap.set('b', { id: 'b', graphType: 23 });
  assert.equal(view.addWaveform('b'), true);
  assert.deepEqual(view.waveformRows, ['a', 'b']);
  assert.equal(view.removeWaveform('a'), true);
  assert.equal(view.removeWaveform('a'), false);
  assert.throws(() => view.addWaveform(''), TypeError);
  assert.throws(() => view.removeWaveform(23), TypeError);
});

test('stacked lanes request only visible traces and resize without refetching', () => {
  const { view, sent } = laneViewer(false);
  view.requestViewport(false);
  assert.equal(sent[0].includeTimeSlots, false);
  assert.deepEqual(
    sent[0].traces.map((t) => t.signalId),
    ['x', 'y', 'z'],
  );
  view.tracks[1].canvas.clientHeight = 200;
  view.requestViewport(false);
  assert.equal(sent.length, 1);
  const fixed = { mode: 'fixed', min: -5, max: 5 };
  view.applyScale('x', fixed);
  view.requestViewport(false);
  assert.deepEqual(
    sent.at(-1).traces.map((t) => [t.signalId, t.scale]),
    [['x', fixed]],
  );
  assert.ok(!view.scales.has(view.scaleKey('y')));
  view.scroll.getBoundingClientRect = () => ({ top: 75, bottom: 125 });
  view.requestViewport(true);
  assert.deepEqual(sent.at(-1).traces.map((t) => t.signalId), ['y']);
});

test('comparison keeps its shared scale when only a single lane is on screen and when its selection changes', () => {
  const { view, sent, panel } = laneViewer(true);
  view.scroll.getBoundingClientRect = () => ({ top: 75, bottom: 125 });
  view.tracks[0].canvas.clientHeight = 90;
  view.requestViewport(false);
  assert.deepEqual(
    sent[0].traces.map((t) => [t.signalId, t.height]),
    [['x', 90], ['y', 70], ['z', 70]],
  );
  view.activeSignals.delete('z');
  view.requestViewport(false);
  assert.deepEqual(sent.at(-1).traces.map((t) => t.signalId), ['x', 'y', 'z']);
  const fixed = { mode: 'fixed', min: -10, max: 25 };
  view.applyScale('y', fixed);
  view.requestViewport(false);
  assert.deepEqual(
    sent.at(-1).traces.map((t) => t.scale),
    [fixed, fixed, fixed],
  );
  view.applyScale('y', null);
  panel.sharedScaleIds = ['x', 'y'];
  view.tracks.pop();
  view.requestViewport(false);
  assert.deepEqual(
    sent.at(-1).traces.map((t) => t.signalId),
    ['x', 'y'],
  );
  assert.deepEqual(
    sent.at(-1).traces.map((t) => t.scale),
    [{ mode: 'auto' }, { mode: 'auto' }],
  );
  panel.sharedScaleIds = ['x'];
  view.tracks.pop();
  view.scroll.getBoundingClientRect = () => ({ top: 25, bottom: 55 });
  view.requestViewport(false);
  assert.deepEqual(
    sent.at(-1).traces.map((t) => t.signalId),
    ['x'],
  );
  panel.sharedScaleIds = [];
  view.tracks.pop();
  const count = sent.filter((message) => message.type === 'viewport').length;
  view.requestViewport(false);
  assert.equal(sent.filter((message) => message.type === 'viewport').length, count);
  assert.equal(view.activeSignals.size, 0);
});

test('Up and Down move directly between stacked lanes in display order', () => {
  const { view } = laneViewer(false);
  view.decorateSelection = view.queueDraw = () => {};
  const key = (key) => view.keydown({ key, target: { closest: () => null }, preventDefault() {} });
  view.selectTrack(view.tracks[0]);
  assert.equal(view.activeSignal, 'x');
  key('ArrowDown');
  assert.equal(view.activeLaneSignal, 'y');
  key('ArrowDown');
  assert.equal(view.activeLaneSignal, 'z');
  key('ArrowUp');
  key('ArrowUp');
  assert.equal(view.activeLaneSignal, 'x');
});
