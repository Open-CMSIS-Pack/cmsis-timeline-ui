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
const { encodeRanges, encodeXY } = require('../../../examples/backends/viewer-backend/protocol');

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
    blocks: new Map(),
    queueDraw() {},
    scroll: { getBoundingClientRect: () => ({ top: 0, bottom: 210 }) },
    send(message) {
      sent.push(message);
    },
    geometry() {},
  });
  return { view, sent, panel };
}

function failTarget(view, req, kind, targetId, code = 'readFailed') {
  view.sessionMessage({ type: 'viewportError', requestId: req.requestId, viewportRevision: req.viewportRevision,
    kind, targetId, code });
}

test('toolbar defaults, backend rules and host restrictions determine the menu and its checkmarks', () => {
  const { view } = laneViewer(false);
  view.options = {};
  view.catalogue = {};
  view.toolbarVisibility = new Map();
  let menu;
  view.popup = (_, items) => { menu = new Map(items.filter(Boolean).map(item => [item.label, item.checked])); };
  view.menuConfig();
  assert.deepEqual([...menu].filter(([, checked]) => checked).map(([label]) => label),
    ['Zoom In', 'Zoom Out', 'Zoom to Fit', 'Jump to End']);
  assert.equal(menu.has('Pause Viewport Updates'), false);

  view.toolbarConfig = {
    pauseUpdates: { visible: true }, in: { enabled: false, visible: true }, fit: { visible: false },
    guides: { visible: true }, freeze: true, addTag: true, futureButton: true,
    out: { enabled: 'false', visible: 'false' },
  };
  view.menuConfig();
  assert.equal(menu.has('Pause Viewport Updates'), false, 'visibility alone cannot enable pause');
  assert.equal(menu.has('Zoom In'), false);
  assert.equal(menu.get('Zoom to Fit'), false);
  assert.equal(menu.get('Horizontal Guide'), true);
  assert.equal(menu.get('Zoom Out'), true, 'invalid fields inherit the defaults');
  assert.ok(!menu.has('Freeze') && !menu.has('Add Data Tag File') && !menu.has('futureButton'));
  view.toolbarConfig.pauseUpdates = { enabled: true };
  view.menuConfig();
  assert.equal(menu.get('Pause Viewport Updates'), false, 'menu only');
  view.toolbarConfig.pauseUpdates = true;
  view.menuConfig();
  assert.equal(menu.get('Pause Viewport Updates'), true, 'boolean shorthand');
  view.options.availableActions = ['guides'];
  assert.equal(view.available('pauseUpdates'), false);
  delete view.options.availableActions;
  view.options.readOnly = true;
  assert.equal(view.available('pauseUpdates'), false);
  view.options = { visibleActions: ['pauseUpdates'] };
  view.toolbarConfig = { pauseUpdates: false };
  view.action('pauseUpdates');
  assert.ok(!view.viewportUpdatesPaused);
});

test('pause holds the displayed graphs and slots across zooms until the latest viewport resumes', async () => {
  const { view, sent } = laneViewer(false);
  view.options = {};
  view.toolbarConfig = { pauseUpdates: { enabled: true, visible: true } };
  view.toolbarLayout = () => {};
  view.tracks[0].rangeScopeIds = [5];
  const points = [{ x: 0, min: 2, max: 12, next: 3 }];
  view.requestViewport(true);
  const first = sent[0];
  for (const trace of first.traces) view.binary(encodeXY(first, trace, 1, { points }).buffer);
  view.binary(encodeRanges(first, 5, 1, [{ x1: 0, x2: 8, what: 1 }]).buffer);
  const graph = view.blocks.get('x'), slots = view.ranges.get(5);

  view.requestViewport(true);
  const pending = sent.at(-1);
  view.refreshViewport(); // Already queued when the user presses Pause.
  view.action('pauseUpdates');
  assert.equal(sent.at(-1).type, 'viewportCancel');
  assert.equal(sent.at(-1).requestId, pending.requestId);
  view.binary(encodeXY(pending, pending.traces[0], 1, { points: [] }).buffer);
  view.binary(encodeRanges(pending, 5, 1, []).buffer);
  failTarget(view, pending, 'request', 0);
  view.zoom(2);
  view.navigate(15, 25);
  view.sessionMessage({ type: 'data', dataRevision: 2 });
  await Promise.resolve();
  assert.equal(view.blocks.get('x'), graph);
  assert.equal(view.ranges.get(5), slots);
  assert.deepEqual(sent.map(r => r.type), ['viewport', 'viewport', 'viewportCancel']);

  view.lastViewportQuery = -Infinity;
  view.action('pauseUpdates');
  await Promise.resolve();
  assert.equal(sent.length, 4);
  const current = sent.at(-1);
  assert.deepEqual([current.type, current.start, current.end, current.dt], ['viewport', 15, 40, 0.25]);
  assert.deepEqual(current.traces.map(t => t.signalId), ['x', 'y', 'z']);
  assert.deepEqual(current.rangeScopeIds, [5]);
  view.binary(encodeXY(current, current.traces[0], 2, { points }).buffer);
  assert.equal(view.blocks.get('x').dt, 0.25);
  view.binary(encodeRanges(current, 5, 2, []).buffer);
  assert.equal(view.ranges.get(5).requestId, current.requestId);
});

test('a refused viewport send recovers the latest visible raster through the transport', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { view, sent } = laneViewer(false);
  view.tracks[0].rangeScopeIds = [5];
  view.socket = { readyState: 1, send(text) {
    const req = JSON.parse(text);
    sent.push(req);
    if (sent.length === 1) return false;
    if (sent.length === 2) throw Error('Transport not writable');
  } };
  delete view.send;
  view.requestViewport(false);
  assert.equal(view.requests.size, 0);
  assert.equal(view.activeSignals.size, 0);
  assert.equal(view.activeScopes.size, 0);
  view.navigate(10, 50, false);
  await Promise.resolve();
  assert.equal(view.requests.size, 0);
  view.lastViewportQuery = -Infinity;
  t.mock.timers.tick(250);
  await Promise.resolve();
  assert.deepEqual(sent.map(r => [r.type, r.start, r.dt]), [
    ['viewport', 0, 1], ['viewport', 10, 0.5], ['viewport', 10, 0.5],
  ]);
  const req = sent.at(-1), trace = req.traces[0];
  view.binary(encodeXY(req, trace, 1, { points: [{ x: 2, min: 4, max: 8, next: 4 }] }).buffer);
  assert.equal(view.blocks.get('x').dt, 0.5);
  assert.equal(view.activeScopes.get(5).requestId, req.requestId);
  t.mock.timers.tick(5000);
  await Promise.resolve();
  assert.equal(sent.length, 3);
});

test('a read failure retries only the affected graph and its dependencies once', async () => {
  const { view, sent } = laneViewer(false);
  view.signalMap.get('x').rangeScopeIds = [5];
  view.requestViewport(false);
  const first = sent[0];
  const sibling = first.traces[1];
  view.binary(encodeXY(first, sibling, 1, { points: [{ x: 0, min: 1, max: 3, next: 3 }] }).buffer);
  const cached = view.blocks.get('y');
  failTarget(view, first, 'graph', sibling.traceId); // Already delivered.
  failTarget(view, first, 'graph', first.traces[0].traceId);
  failTarget(view, first, 'graph', first.traces[0].traceId);
  await Promise.resolve();
  const retry = sent.at(-1);
  assert.notEqual(retry.requestId, first.requestId);
  assert.deepEqual(retry.traces.map(t => t.signalId), ['x']);
  assert.deepEqual(retry.rangeScopeIds, [5]);
  assert.equal(view.blocks.get('y'), cached);
  failTarget(view, retry, 'request', 0);
  view.requestViewport(false);
  assert.equal(sent.filter(m => m.type === 'viewport').length, 2);
  assert.equal(view.activity, 'readFailed');
});

test('scope recovery keeps overlays and shared scales on a matching request', async () => {
  const { view, sent } = laneViewer(true);
  view.tracks[0].rangeScopeIds = [5, 6];
  view.signalMap.get('x').rangeScopeIds = [5];
  view.requestViewport(false);
  const first = sent[0];
  view.binary(encodeRanges(first, 6, 1, []).buffer);
  failTarget(view, first, 'ranges', 5);
  await Promise.resolve();
  const retry = sent.at(-1);
  assert.deepEqual(retry.traces.map(t => t.signalId), ['x', 'y', 'z']);
  assert.deepEqual(retry.rangeScopeIds, [5]);
  const trace = retry.traces[0];
  view.binary(encodeXY(retry, trace, 2, { points: [{ x: 0, min: 1, max: 3, next: 3 }] }).buffer);
  view.binary(encodeRanges(retry, 5, 2, []).buffer);
  assert.equal(view.blocks.get('x').scopes.get(5), view.ranges.get(5));
  assert.equal(view.ranges.get(6).requestId, first.requestId);
  assert.equal(view.ranges.get(5).requestId, retry.requestId);
});

test('a refused send preserves the read retry limit for a ranges-only request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { view, sent } = laneViewer(false);
  view.tracks = [{ ...view.tracks[0], info: true, ids: [], rangeScopeIds: [5] }];
  view.send = req => {
    sent.push(req);
    return sent.length !== 2;
  };
  view.requestViewport(false);
  failTarget(view, sent[0], 'ranges', 5);
  await Promise.resolve();
  assert.equal(view.requests.size, 0);
  view.lastViewportQuery = -Infinity;
  t.mock.timers.tick(250);
  await Promise.resolve();
  assert.equal(sent.length, 3);
  const retry = sent[2];
  assert.deepEqual(retry.traces, []);
  assert.deepEqual(retry.rangeScopeIds, [5]);
  failTarget(view, retry, 'ranges', 5);
  view.requestViewport(false);
  assert.equal(view.requests.size, 0);
  assert.equal(sent.length, 3);
  assert.equal(view.activity, 'readFailed');
});

test('a request-wide failure retries unfinished targets and permanent errors are terminal', async () => {
  const { view, sent } = laneViewer(false);
  view.tracks[0].rangeScopeIds = [5];
  view.requestViewport(false);
  const req = sent[0];
  view.binary(encodeRanges(req, 5, 1, []).buffer);
  failTarget(view, req, 'graph', req.traces[0].traceId, 'unsupportedFormat');
  failTarget(view, req, 'request', 0);
  await Promise.resolve();
  const retry = sent.at(-1);
  assert.deepEqual(retry.traces.map(t => t.signalId), ['y', 'z']);
  assert.deepEqual(retry.rangeScopeIds, []);
  failTarget(view, req, 'request', 0);
  failTarget(view, retry, 'request', 0, 'invalidRequest');
  view.requestViewport(false);
  assert.equal(sent.filter(m => m.type === 'viewport').length, 2);
});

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
