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
const test = require('node:test');
const { Viewer, decodeBlock, projectedPoints, timeText, division, parseScale } = require('../viewer');
const { presentations } = require('../analysis-views');
const { TimelineLane, timeSlotOverlayId } = require('../viewer-objects');

const traces = [11, 12].map((traceId) => ({
  traceId,
  signalId: `signal-${traceId}`,
  graphType: 1,
  scale: { mode: 'fixed', min: 0, max: 4095 },
}));
const request = {
  sessionId: 7,
  requestId: 42,
  viewportRevision: 3,
  t0: 1000,
  dt: 10,
  width: 6,
  traces,
  rangeScopeIds: [5],
};
const names = new Map([[1, 'xy']]);
const vector = (hex) => Uint8Array.from(Buffer.from(hex.replace(/\s/g, ''), 'hex')).buffer;
const current = vector(`4e000000400001000100010007000000 2a0000000c0000000300000009000000
  0000000000408f400000000000002440 00000000000000000000000000feaf40 0200009200ac00b810c005000084`);
const voltage = vector(`48000000400001000100010007000000 2a0000000b0000000300000009000000
  0000000000408f400000000000002440 00000000000000000000000000feaf40 0000008103000082`);
const ranges = vector(
  `30000000300001000000020007000000 2a000000050000000300000009000000 0000000000408f400000000000002440`,
);

test('decodes both independently specified XY vectors, including left carry and point annotations', () => {
  const b = decodeBlock(current, request, names);
  assert.deepEqual(
    b.points.map((p) => [p.x, p.low, p.high, p.next, p.overflow]),
    [
      [1, 512, 3072, 2048, true],
      [4, 1024, 1024, 1024, false],
    ],
  );
  const a = decodeBlock(voltage, request, names);
  assert.deepEqual(
    a.points.map((p) => [p.x, p.next]),
    [
      [-1, 256],
      [2, 512],
    ],
  );
  assert.deepEqual(decodeBlock(ranges, request, names).ranges, []);
  assert.throws(() => decodeBlock(current.slice(0, -1), request, names), /block/);
  const corrupt = voltage.slice(0);
  new DataView(corrupt).setUint16(70, 0x9000, true);
  assert.throws(() => decodeBlock(corrupt, request, names), /truncated/i);
});

test('right continuation is a final two-byte XY annotation and carries no value', () => {
  const bytes = new Uint8Array(voltage.byteLength + 2);
  bytes.set(new Uint8Array(voltage));
  const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length, true);
  view.setUint16(bytes.length - 2, 0xc040, true);
  assert.equal(decodeBlock(bytes.buffer, request, names).continuesRight, true);
  view.setUint16(68, 0xc040, true);
  assert.throws(() => decodeBlock(bytes.buffer, request, names), /right continuation/);
});

test('generic time slots outline their own columns and only the selected audio box is filled', () => {
  const calls = [];
  const ctx = {
    strokeRect(...xywh) { calls.push(['outline', this.strokeStyle, ...xywh]); },
    fillRect(...xywh) { calls.push(['fill', this.fillStyle, ...xywh]); },
  };
  const block = { t0: 10, dt: 2, width: 8, ranges: [
    { x: 0, end: 2, what: 23 }, { x: 3, end: 6, what: 23 }, { x: 7, end: 7, what: 23 },
  ] };
  const viewer = Object.assign(Object.create(Viewer.prototype), { start: 10 });
  viewer.drawRanges(ctx, block, 20, 2, false, { time: 16, end: 22 });
  assert.deepEqual(calls, [], 'a fresh viewer leaves time-slot borders and fill off');
  viewer.drawRanges(ctx, block, 20, 2, false, { time: 16, end: 22 }, undefined, true);
  viewer.drawRanges(ctx, block, 20, 2, true);
  assert.deepEqual(calls, [
    ['outline', '#aaaaaa80', 0.5, 0.5, 1, 19], ['fill', '#aaaaaa30', 3, 0, 3, 20],
    ['outline', '#aaaaaa80', 3.5, 0.5, 2, 19], ['fill', '#aaaaaa80', 7, 0, 1, 20],
  ]);
});

test('slot edges and XY points share columns at a late time origin and during cached zoom', () => {
  const dt = 10_000_000 / 135;
  const block = {
    t0: 217_700_000_000, dt, width: 40,
    ranges: [{ x: 13, end: 26, what: 23 }, { x: 26, end: 26, what: 23 }],
    points: [{ x: 13, low: 0, high: 1, next: 1 }, { x: 26, low: 0, high: 0, next: 0 }],
  };
  for (const [viewStart, viewDt, left, end, point] of [
    [block.t0, dt, 13, 26, 26],
    [block.t0 + 1_000_000, dt / 2, -1, 25, 25],
    [block.t0 + 1_000_001, dt / 2, -2, 25, 24],
  ]) {
    const calls = [];
    const ctx = {
      strokeRect(...rect) { calls.push(rect); },
      fillRect(...rect) { calls.push(rect); },
    };
    const viewer = Object.assign(Object.create(Viewer.prototype), { start: viewStart });
    viewer.drawRanges(ctx, block, 20, viewDt, false, null, null, true);
    assert.deepEqual(calls, [[left + 0.5, 0.5, end - left - 1, 19], [point, 0, 1, 20]]);
    assert.deepEqual(projectedPoints(block, viewStart, viewDt, true).map(p => p.x), [left, point]);
  }
});

test('time-slot overlay actions apply to individual lanes and require visible support', () => {
  const st = { id: 'sensor', label: 'Sensor' };
  const signals = ['volts', 'amps'].map(id => ({ id, label: id, streamId: st.id, rangeScopeIds: [5] }));
  const tracks = signals.map(({ id }) => ({
    ids: [id], singleSignal: id, st, timeSlotOverlayId: timeSlotOverlayId(st, id),
  }));
  const batch = { requestId: 1, dataRevision: 2, rangeKinds: new Set([2, 19]) };
  const refreshes = [];
  const view = Object.assign(Object.create(Viewer.prototype), {
    flags: {}, options: {}, panels: new Map([[st.id, { tracks }]]), timeSlotOverlays: new Set(),
    signalMap: new Map(signals.map(signal => [signal.id, signal])),
    renderers: new Map(signals.map(({ id }) => [id, {}])), blocks: new Map(),
    catalogue: { rangeScopes: [{ id: 5, blockTimeSlots: true }] }, buttons: new Map(), views: new Map(),
    queueDraw() {}, rememberView() {},
    refreshViewport(force) { refreshes.push(force); },
  });
  view.restoreLayers({ 'range:23': true });
  const slots = (id = 'volts') => view.sidebarActions(st, id).find(i => i.label === 'Time-slot boxes');
  assert.deepEqual(view.sidebarActions(st).filter(i => i.label.startsWith('Time-slot boxes')).map(i => i.label),
    ['Time-slot boxes · volts', 'Time-slot boxes · amps']);
  assert.equal(view.sidebarActions().some(i => i.label === 'Time-slot boxes'), false);
  assert.equal(slots().checked, false);
  slots().click();
  assert.equal(slots().checked, true);
  assert.equal(slots('amps').checked, false);
  slots().click();
  assert.deepEqual(refreshes, [false, false]);

  view.catalogue.rangeScopes = [{ id: 6, blockTimeSlots: true }];
  view.blocks.set('volts', { requestId: 1, dataRevision: 2, scopes: new Map([[5, batch]]) });
  assert.equal(slots(), undefined);
  batch.rangeKinds.add(23);
  assert.equal(slots().checked, false);
  batch.dataRevision++;
  assert.equal(slots(), undefined);
  view.catalogue.rangeScopes = [{ id: 5, blockTimeSlots: true }];
  tracks.length = 0;
  assert.equal(slots(), undefined);
});

test('audio, filmstrip and scalar overlays draw independently of a dedicated InfoLane', () => {
  const viewer = Object.assign(Object.create(Viewer.prototype), { start: 0, timeSlotOverlays: new Set() });
  const batch = { t0: 0, dt: 1, width: 10, ranges: [{ x: 1, end: 4, what: 23 }] };
  const paint = [];
  const ctx = { strokeRect() { paint.push('outline'); }, fillRect() { paint.push('fill'); } };
  const draw = (lane, kind) => {
    paint.length = 0;
    TimelineLane.prototype.drawRanges.call({ viewer, ...lane }, ctx, [batch], 24, 1,
      kind === 'audio' ? { time: 1, end: 4 } : null);
    return [...paint];
  };
  const info = { info: true, rangeTypes: new Set([23]) };
  assert.deepEqual(draw(info), ['outline']);
  for (const kind of ['audio', 'image', 'values']) {
    const lane = { st: { id: kind, kind }, timeSlotOverlayId: kind };
    assert.deepEqual(draw(lane, kind), []);
    viewer.timeSlotOverlays.add(kind);
    assert.deepEqual(draw(lane, kind), kind === 'audio' ? ['fill', 'outline'] : ['outline']);
    viewer.timeSlotOverlays.delete(kind);
  }
  assert.deepEqual(draw(info), ['outline']);
});
test('derived lanes are controlled by their context actions', () => {
  const stream = {
    id: 'gyro', label: 'Gyroscope', vector3D: { inputs: ['X', 'Y', 'Z'], label: '3D angular velocity' },
  };
  const signals = stream.vector3D.inputs.map((id, i) => ({
    id, streamId: stream.id, fieldName: 'Input ' + i, graphType: 1, unit: 'deg/s', analysis: {kind: 'scalar'},
  }));
  const catalogue = { streams: [stream], signals };
  const views = presentations(catalogue);
  const gyro = [...views.values()].find(v => v.view === 'gyro-vector');
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    catalogue, views, options: {}, flags: {}, expansion: new Map(), order: new Map(),
    panels: new Map([[stream.id, {st: stream}]]), shownViews: new Set(), buttons: new Map(),
    names: new Map([[1,'xy'], [6,'Vector3D']]), blocks: new Map(),
    signalMap: new Map([...signals.map(s => [s.id,s]), ...views]),
    renderers: new Map(signals.map(s => [s.id, {}]).concat([[gyro.id, {}]])),
    renderRows() {
      this.tracks = [{ids: signals.map(s => s.id)}, ...[...this.shownViews].map(id => ({ids:[id]}))];
    },
    geometry() {}, queueDraw() {}, rememberView() {},
  });
  viewer.restoreLayers();
  viewer.renderRows();
  const show = id => viewer.sidebarActions(stream, id).find(a => a?.label === 'Show 3D angular velocity');
  const spectrum = () => viewer.sidebarActions(stream, 'X').find(a => a?.label === 'Show Spectrogram');
  assert.equal(show().checked, false);
  assert.equal(spectrum().checked, false);
  show().click();
  spectrum().click();
  assert.equal(show().checked, true);
  assert.equal(spectrum().checked, true);
  const actions = viewer.sidebarActions(stream, 'X').filter(Boolean).map(item => item.label);
  assert.deepEqual(actions, ['Reset to defaults', 'Open in Separate Window', 'Show Spectrogram', 'Show 3D angular velocity']);
  show(gyro.id).click();
  assert.ok(!viewer.tracks.some(t => t.ids.includes(gyro.id)));
  for (const {id} of signals) assert.equal(show(id).checked, false);
  show('Y').click();
  assert.equal(show().checked, true);
  assert.equal(viewer.tracks.filter(t => t.ids.includes(gyro.id)).length, 1);
  show('Z').click();
  viewer.views = presentations({...catalogue, signals: signals.slice(0,2)});
  assert.equal(show('X'), undefined);
});

test('slice intervals and start markers use the signal colour in a selected timeslot', () => {
  const base = '#ee9950';
  const start = 217_700_000_000, dt = 10_000_000 / 135;
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    start, span: 30 * dt, w: 30, colours: new Map([['signal', base]]), drawModes: new Map(),
    timeSlotHighlights: new Map([['audio', { scopeId: 1, time: start + 8 * dt, end: start + 12 * dt }]]),
  });
  const block = { t0: start, dt, items: [{ x: 2, x2: 10 }, { x: 10 }, { x: 13 }] };
  const draw = mode => {
    viewer.drawModes.set('signal', mode);
    const marks = [];
    const ctx = {
      globalAlpha: 1,
      fillRect(...rect) {
        assert.equal(this.fillStyle, base);
        marks.push([this.globalAlpha, ...rect]);
      },
      fillText() { assert.equal(this.fillStyle, '#333'); },
    };
    viewer.drawItems(ctx, block, 'signal', 30, 20, { text: '#333' }, 'slices', { st: { id: 'audio' } });
    return marks;
  };
  const starts = [2, 10, 13].map(x => [1, x, 2, 2, 16]);
  assert.deepEqual(draw('States'), [[0.24, 2, 3, 8, 14], ...starts]);
  assert.deepEqual(draw('Discrete'), starts);
});

test('3D vectors keep their stroke and tip colours within a selected timeslot', () => {
  const signal = { id: 'vector', streamId: 'gyro', view: 'gyro-vector', inputs: ['X', 'Y', 'Z'] };
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    signalMap: new Map([[signal.id, signal]]), options: {}, start: 0, span: 800, w: 80,
    timeSlotHighlights: new Map([['gyro', { scopeId: 4, time: 19, end: 20 }]]),
  });
  const Renderer = viewer.rendererType(signal);
  const renderer = new Renderer(viewer, signal.id);
  const block = { t0: 0, dt: 10, items: [15, 19, 20].map(time => ({
    time, x: Math.floor(time / 10), values: [1, 0.5, -0.5],
  })) };
  const strokes = [], tips = [];
  const ctx = {
    beginPath() {}, moveTo() {}, lineTo() {}, fill() {},
    stroke() { strokes.push([this.strokeStyle, this.lineWidth]); },
    arc(x, y, radius) { tips.push([this.fillStyle, radius]); },
  };
  renderer.draw(ctx, block, 80, 50, {});
  assert.deepEqual(strokes.slice(4, 8), strokes.slice(0, 4));
  assert.deepEqual(strokes.slice(8), strokes.slice(0, 4));
  assert.deepEqual(strokes[3], ['#edb457', 2]);
  assert.deepEqual(tips, [['#edb457', 2.5], ['#edb457', 2.5], ['#edb457', 2.5]]);
});

test('unnamed PCM channels can each enable an independent spectrogram', () => {
  const stream = { id: 'audio', label: 'Audio', kind: 'audio' };
  const signals = ['left', 'right'].map((id) => ({
    id, streamId: stream.id, graphType: 23, analysis: { kind: 'scalar' },
  }));
  const catalogue = { streams: [stream], signals, graphTypes: [{ handle: 23, name: 'XyGraph' }] };
  const views = presentations(catalogue);
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    catalogue, views, options: {}, panels: new Map(), expansion: new Map(), shownViews: new Set(),
    signalMap: new Map(signals.map(signal => [signal.id, signal])),
    renderRows() {}, geometry() {}, rememberView() {},
  });
  const spectra = () => viewer.sidebarActions(stream).filter(action => action?.label.startsWith('Show Spectrogram'));
  assert.deepEqual(spectra().map(action => action.label), ['Show Spectrogram · Channel 1', 'Show Spectrogram · Channel 2']);
  spectra()[1].click();
  assert.deepEqual(spectra().map(action => action.checked), [false, true]);
});

test('restoring a saved derived lane with a legacy mute keeps it selected in its own stream', async () => {
  const views = ['Front', 'Rear'].map(streamId => ({
    id: 'vector-' + streamId, streamId, parent: streamId, view: 'gyro-vector',
    label: '3D angular velocity', placement: 'group',
  }));
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    views: new Map(views.map(v => [v.id, v])), shownViews: new Set(), expansion: new Map(),
    tracks: [], catalogue: {}, flags: {}, options: {}, signalMap: new Map(), toolbarLayout() {},
    renderers: new Map(), blocks: new Map(),
    renderRows() { this.tracks = [...this.shownViews].map(id => ({ ids: [id] })); },
    geometry() {}, inspect() {},
  });
  await viewer.restoreSelection({
    shownViews: ['vector-Rear'], timelineLayers: { 'view:gyro-vector': false, 'range:23': true },
    timeSlotOverlays: [JSON.stringify(['Rear', 'vector-Rear'])],
  });
  assert.deepEqual(viewer.tracks.map(t => t.ids), [['vector-Rear']]);
  assert.deepEqual(Object.fromEntries(viewer.layerOverrides), {});
  assert.deepEqual([...viewer.timeSlotOverlays], [JSON.stringify(['Rear', 'vector-Rear'])]);
  const show = id => viewer.sidebarActions({ id }).find(a => a?.label === 'Show 3D angular velocity');
  assert.equal(show('Front').checked, false);
  assert.equal(show('Rear').checked, true);
});

test('a cached zoom collapses multiple points in a column without modifying the source', () => {
  const b = decodeBlock(current, request, names);
  const merged = projectedPoints(b, 1000, 100);
  assert.equal(merged.length, 1);
  assert.deepEqual([merged[0].low, merged[0].high, merged[0].next], [512, 3072, 1024]);
  assert.equal(b.points.length, 2);
});

test('decodes a separate outgoing level on either side of the extrema and rejects reversed extrema', () => {
  const bytes = current.slice(0);
  const view = new DataView(bytes);
  for (const next of [4, 4095]) {
    view.setUint16(70, 0xb000 | next, true);
    const [point] = decodeBlock(bytes, request, names).points;
    assert.deepEqual([point.low, point.high, point.next], [512, 3072, next]);
  }
  view.setUint16(68, 0xa000 | 511, true);
  assert.throws(() => decodeBlock(bytes, request, names), /Invalid Min\/Max/);
});

test('a cached merged point preserves clipped extrema and takes the final hold from the latest point', () => {
  const block = {
    t0: 0,
    dt: 1,
    points: [
      { x: 0, low: 0, high: 90, next: 0, clip: 17 },
      { x: 1, low: 2, high: 190, next: 120, clip: 8 },
    ],
  };
  const [merged] = projectedPoints(block, 0, 10);
  assert.deepEqual([merged.low, merged.high, merged.next, merged.clip], [0, 190, 120, 9]);
});

test('the step projection prepares final vertical bounds and takes only the preceding exit into the next column', () => {
  const block = {
    t0: 0,
    dt: 1,
    points: [
      { x: 0, low: 4095, high: 4095, next: 4095, clip: 32 },
      { x: 2, low: 3, high: 5, next: 0, clip: 16 },
      { x: 3, low: 4, high: 5, next: 5, clip: 0 },
      { x: 4, low: 6, high: 9, next: 7, clip: 0 },
    ],
  };
  const bounds = (steps) => projectedPoints(block, 0, 2, steps)
    .slice(1).map(({ low, high, next, clip }) => [low, high, next, clip]);
  assert.deepEqual(bounds(true), [[0, 4095, 5, 9], [5, 9, 7, 0]]);
  assert.deepEqual(bounds(false), [[0, 5, 5, 1], [6, 9, 7, 0]]);
});

function model() {
  const v = Object.create(Viewer.prototype);
  v.names = names;
  v.sessionId = 7;
  v.blocks = new Map();
  v.queueDraw = () => {};
  v.requests = new Map([
    [
      42,
      { ...request, scopes: new Map(), done: new Set(), targets: new Map(traces.map((t) => [t.traceId, t])) },
    ],
  ]);
  v.activeSignals = new Map(traces.map((t) => [t.signalId, 42]));
  return v;
}
test('trace routing and range revisions survive reorder, duplicate delivery and a retired sibling', () => {
  for (const order of [
    [current, voltage, ranges],
    [voltage, ranges, current],
    [ranges, current, voltage],
  ]) {
    const v = model();
    for (const b of order) v.binary(b);
    v.binary(current);
    assert.equal(v.requests.size, 0);
    assert.equal(v.blocks.size, 2);
    assert.equal(v.blocks.get('signal-11').points[0].next, 256);
    assert.equal(v.blocks.get('signal-12').scopes.get(5).dataRevision, 9);
  }
  const v = model();
  v.activeSignals.set('signal-12', 43);
  v.binary(current);
  v.binary(voltage);
  v.binary(ranges);
  assert.deepEqual([...v.blocks.keys()], ['signal-11']);
  assert.ok(v.blocks.get('signal-11').scopes.has(5));
});
test('time ruler uses source units and 1/2/5/7 per decade', () => {
  assert.equal(timeText(2500000), '2.5 ms');
  assert.equal(timeText(12, 's'), '12 s');
  assert.equal(division(510), 700);
});

test('manual amplitude limits accept engineering prefixes and the signal unit', () => {
  assert.equal(parseScale('2.5 mV', 'V'), 0.0025);
  assert.equal(parseScale('-1 V', 'V'), -1);
  assert.equal(parseScale('3e-2', 'V'), 0.03);
  assert.equal(parseScale('12 k', 'Hz'), 12000);
  assert.ok(Number.isNaN(parseScale('3 mA', 'V')));
});

test('progressive indexing expands the initial fit and preserves explicit navigation', () => {
  const v = Object.assign(Object.create(Viewer.prototype), {
    initialFit: true,
    start: 0,
    span: 1,
    revision: 0,
    queueDraw() {},
    refreshViewport() {},
    statusLayout() {},
  });
  v.fitInitialRange(null, true);
  v.fitInitialRange({ start: 20, end: 30 }, true);
  assert.deepEqual([v.start, v.span, v.marker], [20, 10, 20]);
  v.fitInitialRange({ start: 15, end: 40 }, true);
  assert.deepEqual([v.start, v.span, v.marker], [15, 25, 15]);
  v.navigate(18, 5);
  v.fitInitialRange({ start: 10, end: 100 }, false);
  assert.deepEqual([v.start, v.span], [18, 5]);
  v.sessionId = 1;
  v.catalogue = {};
  v.message({ type: 'data', sessionId: 1, range: { start: 10, end: 200 } });
  assert.equal(v.catalogue.range.end, 200);
  assert.deepEqual([v.start, v.span], [18, 5]);
});

test('collapsing and reopening a group preserves the expansion and visibility of its descendants', () => {
  const v = Object.assign(Object.create(Viewer.prototype), {
    catalogue: {
      tree: [
        {
          id: 'root',
          kind: 'group',
          children: [
            {
              id: 'inner',
              kind: 'group',
              children: [{ id: 'leaf', kind: 'group', children: [{ id: 'a', kind: 'signal' }] }],
            },
            { id: 'other', kind: 'group', children: [] },
          ],
        },
      ],
      streams: [{ id: 'leaf', fields: [{ name: 'A', signalId: 'a' }] }],
    },
    signalMap: new Map([['a', { id: 'a', streamId: 'leaf' }]]),
    streamOrder: new Map(),
    order: new Map(),
    expansion: new Map(),
    selection: new Map(),
  });
  const displayed = () => v.filteredStreams().map(s => s.id);
  assert.deepEqual(displayed(), ['root', 'inner', 'leaf', 'other']);
  assert.deepEqual(v.streams().find((s) => s.id === 'leaf').ancestors, ['root', 'inner']);
  v.expansion.set('inner', 'closed');
  assert.deepEqual(displayed(), ['root', 'inner', 'other']);
  v.expansion.set('root', 'closed');
  assert.deepEqual(displayed(), ['root']);
  v.selection.set('other', false);
  v.expansion.set('root', 'open');
  assert.deepEqual(displayed(), ['root', 'inner']);
  v.expansion.set('inner', 'open');
  assert.deepEqual(displayed(), ['root', 'inner', 'leaf']);
});
