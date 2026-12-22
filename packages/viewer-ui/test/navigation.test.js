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
const { Viewer, blockTimeText } = require('../viewer');

test('block ruler uses recording precision and carries rounded times', () => {
  assert.equal(blockTimeText(5.012, false), '5:12');
  assert.equal(blockTimeText(125, false), '2:05:0');
  assert.equal(blockTimeText(5.0125, true), '5:12.500');
  assert.equal(blockTimeText(3605.000003, true), '1:00:05:0.3');
  assert.equal(blockTimeText(59.9999999, true), '1:00:0.0');
});

test('block statistics distinguish empty blocks from no selection', () => {
  const panel = { stats: {}, st: { id: 'm', blockCount: 2 } };
  const host = { options: { blockLayout: true }, details: new Map() };
  Viewer.prototype.stats.call(host, panel);
  assert.match(panel.stats.textContent, /slot: -.*block: - of 2.*block-size: -/);
  host.details.set('m', { timeslot: 0, blockNumber: 1, size: 0 });
  Viewer.prototype.stats.call(host, panel);
  assert.equal(panel.stats.textContent, 'slot: 0 block: 1 of 2 block-size: 0 bytes');
});

test('frame-driven viewport requests stay responsive when window timers are throttled', async t => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', () => assert.fail('viewport used a throttled timer'));
  const frames = [];
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  const requests = [];
  const view = Object.assign(Object.create(Viewer.prototype), {
    sessionId: 1, revision: 1,
    requestViewport(force) { requests.push([this.revision, force]); },
  });
  view.refreshViewport(false);
  view.refreshViewport(true);
  await Promise.resolve();
  assert.deepEqual(requests, [[1, true]]);

  now += 4;
  view.revision++;
  view.refreshViewport(false);
  await Promise.resolve();
  assert.equal(frames.length, 1);
  now += 4;
  frames.shift()();
  view.revision++;
  view.refreshViewport(true);
  assert.equal(frames.length, 1);
  now += 8;
  frames.shift()();
  assert.deepEqual(requests, [[1, true], [3, true]]);
  assert.equal(frames.length, 0);

  now += 200;
  view.refreshViewport(false);
  await Promise.resolve();
  assert.deepEqual(requests[2], [3, false]);
  view.refreshViewport(true);
  view.disposed = true;
  await Promise.resolve();
  assert.equal(requests.length, 3);
  assert.equal(frames.length, 0);
});

function viewerFixture() {
  const slot = {};
  const track = {
    slot,
    st: { id: 'camera', kind: 'image' },
    ids: ['frame'],
    canvas: { getBoundingClientRect: () => ({ top: 20 }) },
  };
  const calls = [];
  function addEventListener(event, listener) {
    this[event] = listener;
  }
  const surface = { scrollTop: 0, addEventListener };
  const v = Object.assign(Object.create(Viewer.prototype), {
    ruler: { getBoundingClientRect: () => ({ left: 100, right: 600, width: 500 }) },
    rulerRow: { addEventListener },
    split: { addEventListener },
    root: { focus() {} },
    navigationTracks: new WeakMap([[slot, track]]),
    scroll: surface,
    start: 0,
    span: 1000,
    flags: {},
    names: new Map([[4, 'filmstrip']]),
    signalMap: new Map([['frame', { graphType: 4 }]]),
    closeMenu() {},
    queueDraw() {},
    selectTrack() {},
    drag(event, move, finish) {
      this.move = move;
      this.finish = finish;
    },
    navigate(start, span) {
      this.start = start;
      this.span = span;
    },
    setMarker(time) {
      calls.push(['marker', time]);
    },
    filmHit(_, time, y) {
      calls.push(['hit', time, y]);
      return time < 300 && { time: 123 };
    },
    openMedia(st, mode, time) {
      calls.push([st.id, mode, time]);
    },
  });
  v.bindTimeline(surface);
  v.bindTimelineWheel();
  function event(area, x = 200, plot = slot) {
    const classes =
      {
        filmstrip: ['.sv-wave', '.sv-plot'],
        track: ['.sv-wave', '.sv-plot'],
        heading: ['.sv-statistics'],
        sidebar: ['.sv-left'],
        grip: ['.sv-grip'],
        split: ['.sv-split'],
      }[area] || [];
    return {
      button: 0,
      clientX: x,
      clientY: 45,
      pointerType: 'mouse',
      target: {
        closest(selectors) {
          const match = selectors.split(',').find((item) => classes.includes(item));
          return match === '.sv-plot' ? plot : match || null;
        },
      },
      preventDefault() {
        this.prevented = true;
      },
    };
  }
  return { v, surface, event, calls, track };
}

test('the shared time axis handles wheel navigation across the filmstrip, headers and empty space', () => {
  const { v, surface, event } = viewerFixture();
  for (const area of ['filmstrip', 'heading', 'background']) {
    v.navigate(0, 1000);
    const wheel = { ...event(area), deltaX: 0, deltaY: -100 };
    surface.wheel(wheel);
    assert.ok(wheel.prevented && v.span < 1000, area);
    assert.ok(Math.abs(v.start + 0.2 * v.span - 200) < 1e-9, 'pointer time remains anchored');
    v.navigate(0, 1000);
    surface.wheel({ ...event(area), deltaX: -25, deltaY: 1 });
    assert.deepEqual([v.start, v.span], [-50, 1000]);
  }
  for (const sample of [event('sidebar', 70), event('grip', 99), event('background', 99)]) {
    const wheel = { ...sample, deltaX: 0, deltaY: 100 };
    surface.wheel(wheel);
    assert.ok(!wheel.prevented, 'the sidebar keeps native wheel scrolling');
    assert.deepEqual([v.start, v.span], [-50, 1000]);
  }
});

test('wheel zoom includes resize handles from the first to the last timeline column', () => {
  const { v, surface, event } = viewerFixture();
  for (const [receiver, area, x] of [
    [v.split, 'split', 100], [surface, 'grip', 200], [surface, 'grip', 599.5], [v.rulerRow, 'ruler', 300],
  ]) {
    v.navigate(0, 1000);
    const wheel = { ...event(area, x), deltaX: 0, deltaY: -40 };
    receiver.wheel(wheel);
    assert.equal(wheel.prevented, true);
    assert.ok(v.span < 1000);
    const anchor = (x - 100) / 500;
    assert.ok(Math.abs(v.start + anchor * v.span - anchor * 1000) < 1e-9);
  }
  const span = v.span;
  const gutter = { ...event('background', 600), deltaX: 0, deltaY: 40 };
  surface.wheel(gutter);
  assert.equal(gutter.prevented, true, 'the right gutter cannot scroll signal rows');
  assert.equal(v.span, span);
});

test('two coarse wheel events reproduce one old zoom step and precision gestures remain continuous', () => {
  const { v, surface, event } = viewerFixture();
  for (const [delta, mode, ctrl, gain] of [
    [100, 0, false, 0.003], [-100, 0, false, 0.003], [3, 1, false, 0.003],
    [1, 2, false, 0.003], [4.25, 0, false, 0.0045], [-2, 0, true, 0.0045],
    [80, 0, true, 0.0045], [26, 0, false, 0.00375],
  ]) {
    v.navigate(0, 1000);
    const wheel = { ...event('filmstrip'), deltaX: 0, deltaY: delta, deltaMode: mode, ctrlKey: ctrl };
    surface.wheel(wheel);
    surface.wheel(wheel);
    const pixels = Math.max(-250, Math.min(250, delta * [1, 16, 500][mode]));
    assert.ok(Math.abs(v.span - 1000 * Math.exp(2 * pixels * gain)) < 1e-8);
    assert.ok(Math.abs(v.start + 0.2 * v.span - 200) < 1e-9);
  }
});

test('a primary click sets the green cursor and a native double-click opens the visible frame by its own time', () => {
  const { v, surface, event, calls } = viewerFixture();
  const click = (x) => {
    surface.pointerdown(event('filmstrip', x));
    v.finish({ ...event('background', x), type: 'pointerup' });
  };
  click(200);
  assert.deepEqual(calls.splice(0), [['marker', 200]]);
  // The scroll surface captured the pointer, so the browser delivers the double-click there.
  click(201);
  surface.dblclick({ ...event('background', 201), button: 2 });
  assert.deepEqual(calls.splice(0), [['marker', 202]]);
  surface.dblclick(event('background', 201));
  assert.deepEqual(calls.splice(0), [
    ['hit', 202, 25],
    ['camera', 'image', 123],
  ]);
  click(300);
  click(300);
  surface.dblclick(event('background', 300));
  assert.deepEqual(calls, [
    ['marker', 400],
    ['marker', 400],
    ['hit', 400, 25],
  ]);
});

test('a secondary drag zooms and only a stationary primary click places the marker', () => {
  const { v, surface, event, calls } = viewerFixture();
  const press = (area, button = 0) => surface.pointerdown({ ...event(area), button });
  const release = (area, type, x) => v.finish({ ...event(area, x), type });
  press('filmstrip', 2);
  v.move(event('filmstrip', 220));
  release('filmstrip', 'pointerup', 225);
  assert.deepEqual([v.start,v.span], [200,50]);
  press('filmstrip', 2);
  release('filmstrip', 'pointerup', 200);
  assert.deepEqual(calls, []);
  press('filmstrip');
  release('filmstrip', 'pointerup', 200);
  surface.dblclick(event('background'));
  assert.deepEqual(calls.splice(0), [['marker', 210]]);
  press('filmstrip');
  release('filmstrip', 'pointercancel', 200);
  surface.dblclick(event('background'));
  assert.deepEqual(calls, []);
});

function timeSlotFixture() {
  const { v, surface, event } = viewerFixture();
  Object.assign(v, {
    catalogue: { capabilities: ['transition'] },
    w: 500,
    names: new Map([[1, 'xy'], [4, 'filmstrip']]),
    ranges: new Map(), panels: new Map(), signalMap: new Map(),
    timeSlotHighlights: new Map(), timeSlotActions: new Map(),
    selectTrack: Viewer.prototype.selectTrack,
    setMarker: Viewer.prototype.setMarker,
    decorateSelection() {},
    displayMarker(time) { this.marker = time; },
    call(method, params) {
      assert.equal(method, 'transition');
      assert.equal(params.signalId, this.activeSignal);
      return Promise.resolve({ time: { next: 345, previous: 200, snap: 325 }[params.mode] });
    },
    setStatus: assert.fail,
  });
  function group(st, id, scopeId) {
    const el = { scrollIntoView() {} };
    const info = { st, el, info: true, slot: {}, ids: [], timeSlotScopeId: scopeId };
    const signal = { st, el, slot: {}, ids: [id], singleSignal: st.kind === 'values' ? id : undefined };
    v.navigationTracks.set(info.slot, info);
    v.navigationTracks.set(signal.slot, signal);
    v.panels.set(st.id, { st, tracks: [info, signal] });
    v.signalMap.set(id, { streamId: st.id, graphType: st.kind === 'image' ? 4 : 1, rangeScopeIds: [scopeId] });
    v.ranges.set(scopeId, { t0: 0, dt: 2, ranges: [
      { x: 50, end: 120, what: 23 }, { x: 150, end: 225, what: 23 },
    ] });
    return { info, signal };
  }
  const audio = group({ id: 'audio', kind: 'audio' }, 'pcm', 1);
  const gyro = group({ id: 'gyro', kind: 'values' }, 'x', 4);
  const video = group({ id: 'video', kind: 'image' }, 'frame', 7);
  const settled = () => new Promise(resolve => setImmediate(resolve));
  const click = (x, track = gyro.info) => {
    surface.pointerdown(event('track', x, track.slot));
    v.finish({ ...event('background', x), type: 'pointerup' });
    return settled();
  };
  const key = (key, shiftKey = false) => {
    v.keydown({ key, shiftKey, target: { closest: () => null }, preventDefault() {} });
    return settled();
  };
  function bounds(group) {
    const slot = v.timeSlotHighlights.get(group.info.st.id);
    if (!slot) return undefined;
    assert.equal(slot.scopeId, group.info.timeSlotScopeId);
    return [slot.time, slot.end];
  }
  return { v, audio, gyro, video, click, key, bounds, settled };
}

test('Info clicks toggle slot highlighting and Info arrows move it while active', async () => {
  const { v, gyro, click, key, bounds } = timeSlotFixture();
  const check = (marker, time, end) => {
    assert.equal(v.marker, marker);
    assert.deepEqual(bounds(gyro), time == null ? undefined : [time, end]);
  };

  await click(160); // Time 120 in [100, 240).
  check(100, 100, 240);
  await click(260);
  check(300, 300, 450);
  await click(160);
  check(100, 100, 240);
  await click(175); // A different pixel inside the same slot.
  check(100);
  await key('ArrowRight', true);
  check(102);
  await key('ArrowRight');
  check(300);
  await Promise.all([click(160), click(175)]);
  check(100);
  await click(230); // A gap at time 260.
  check(260);

  await click(160);
  await key('ArrowRight');
  check(300, 300, 450);
  await key('ArrowLeft');
  check(100, 100, 240);
  await click(230);
  assert.equal(v.marker, 260);
  assert.deepEqual(bounds(gyro), [undefined, undefined]);
  await key('ArrowRight');
  check(300, 300, 450);
  await key('ArrowLeft', true); // One pixel back into the gap.
  assert.equal(v.marker, 298);
  assert.deepEqual(bounds(gyro), [undefined, undefined]);
  await key('ArrowRight', true);
  check(300, 300, 450);
  await key('ArrowRight', true);
  check(302, 300, 450);
});

test('audio and XY groups independently select, move and clear their highlighted slots', async () => {
  const { v, audio, gyro, click, key, bounds } = timeSlotFixture();
  const first = [100, 240], second = [300, 450];
  const check = (audioSlot, gyroSlot) => assert.deepEqual([bounds(audio), bounds(gyro)], [audioSlot, gyroSlot]);
  await click(160, audio.info);
  check(first, undefined);

  await click(260, gyro.signal);
  assert.equal(v.activeSignal, 'x');
  assert.equal(v.marker, 320);
  check(first, undefined);
  await key('ArrowRight');
  assert.equal(v.marker, 345);
  check(first, undefined);

  await click(160, gyro.info);
  check(first, first);
  await key('ArrowUp');
  assert.equal(v.activeSignal, 'pcm');
  check(first, first);
  await key('ArrowRight');
  assert.equal(v.marker, 345);
  check(first, first);
  await click(260, audio.info);
  check(second, first);
  await click(260, audio.info);
  check(undefined, first);
  await click(160, audio.signal);
  check(undefined, first);
  await click(260, audio.info);
  await click(160, gyro.info);
  check(second, undefined);
});

test('queued slot clicks and arrow keys use their group’s slot times and keep the marker at the latest command', async () => {
  const { v, audio, gyro, click, key, bounds, settled } = timeSlotFixture();
  v.ranges.get(1).ranges.push({ x: 300, end: 350, what: 23 });
  const pending = Promise.withResolvers();
  const query = v.queryTimeSlot.bind(v);
  const audioSteps = [];
  v.queryTimeSlot = (scopeId, mode, time, pixel) => {
    if (scopeId === 1 && mode === 'at') return pending.promise;
    if (scopeId === 1 && mode === 'next') audioSteps.push(time);
    return query(scopeId, mode, time, pixel);
  };
  await click(160, audio.info);
  await key('ArrowRight');
  await key('ArrowRight');
  await click(160, gyro.info);
  await key('ArrowRight');
  assert.deepEqual(bounds(gyro), [300, 450]);
  assert.equal(v.marker, 300);
  pending.resolve({ time: 100, end: 240 });
  await settled();
  assert.deepEqual(audioSteps, [100, 300]);
  assert.deepEqual(bounds(audio), [600, 700]);
  assert.deepEqual(bounds(gyro), [300, 450]);
  assert.equal(v.marker, 300);
});

test('signal clicks and arrows move only the green cursor on audio, video and XY lanes', async t => {
  const { v, audio, video, gyro, click, key, bounds } = timeSlotFixture();
  const lookup = t.mock.method(v, 'queryTimeSlot');
  for (const group of [audio, video, gyro]) {
    await click(160, group.info);
    const before = lookup.mock.callCount();
    const check = marker => {
      assert.equal(v.marker, marker);
      assert.deepEqual(bounds(group), [100, 240]);
      assert.equal(lookup.mock.callCount(), before);
    };
    await click(260, group.signal); // Cross from the highlighted first slot into the second.
    check(320);
    await key('ArrowLeft', true);
    check(318);
    await key('ArrowRight');
    check(345);
    await key('ArrowLeft');
    check(200);
    if (group !== video) {
      v.flags.snap = true;
      await click(260, group.signal);
      check(325);
      v.flags.snap = false;
    }
  }
});

test('a delayed Info step updates its slot while the next Info step starts from the signal cursor', async () => {
  const { v, audio, click, key, bounds, settled } = timeSlotFixture();
  await click(160, audio.info);
  const pending = Promise.withResolvers();
  const query = v.queryTimeSlot.bind(v);
  const steps = [];
  v.queryTimeSlot = (scopeId, mode, time) => {
    steps.push([mode, time]);
    return steps.length === 1 ? pending.promise : query(scopeId, mode, time);
  };
  await key('ArrowRight');
  await click(350, audio.signal); // Time 500, beyond the final slot.
  await key('ArrowUp'); // Return to Info without moving the cursor.
  await key('ArrowRight');
  assert.equal(v.marker, 500);
  pending.resolve({ time: 300, end: 450 });
  await settled();
  assert.deepEqual(steps, [['next', 100], ['next', 500]]);
  assert.deepEqual(bounds(audio), [300, 450]);
  assert.equal(v.marker, 500);
});

test('reverse range selection clips to the ruler and can be cancelled without seeking', () => {
  const { v, surface, event, calls } = viewerFixture();
  surface.pointerdown({ ...event('filmstrip', 450), button: 2 });
  v.move(event('background', 50));
  assert.deepEqual(v.timeSelection, [0, 700]);
  const wheel = { ...event('filmstrip'), deltaX: 0, deltaY: 100 };
  surface.wheel(wheel);
  assert.deepEqual([v.start, v.span], [0, 1000]);
  v.cancelTimeDrag();
  v.finish({ ...event('background', 50), type: 'pointerup' });
  assert.deepEqual([v.start, v.span], [0, 1000]);
  surface.pointerdown({ ...event('filmstrip', 450), button: 2 });
  v.finish({ ...event('background', 50), type: 'pointerup' });
  assert.deepEqual([v.start, v.span], [0, 700]);
  surface.pointerdown(event('filmstrip', 450));
  v.move(event('filmstrip', 425));
  assert.deepEqual([v.start, v.span], [35, 700]);
  assert.equal(v.timeSelection, null);
  v.finish({ ...event('background', 400), type: 'pointerup' });
  assert.deepEqual([v.start, v.span], [70, 700]);
  assert.deepEqual(calls, []);
});

test('the green cursor stays visible under the stationary hover cursor and its horizontal guide', () => {
  const track = { canvas: { getBoundingClientRect: () => ({ top: 0 }) } };
  const v = Object.assign(Object.create(Viewer.prototype), {
    start: 0,
    span: 100,
    marker: 50,
    hover: 51,
    hoverY: 2,
    hoverTrack: track,
    flags: { marker: true, cursor: true, guides: true },
  });
  const pixels = Array.from({ length: 4 }, () => []);
  const ctx = {
    fillRect(x, y, w, h) {
      for (let row = y; row < y + h; row++)
        for (let col = x; col < x + w; col++) pixels[row][col] = this.fillStyle;
    },
  };
  v.drawCursors(ctx, 10, 4, track);
  assert.deepEqual(
    pixels.map((row) => row[5]),
    Array(4).fill('#57ba70'),
  );
  v.hover = 70;
  v.drawCursors(ctx, 10, 4, track);
  assert.equal(pixels[0][7], '#f46764');
  assert.equal(pixels[0][5], '#57ba70');
});

test('the hosted video player opens in the click handler without fetching a duplicate frame', async () => {
  const posted = [];
  const view = Object.assign(Object.create(Viewer.prototype), {
    options: { onAction: (message) => posted.push(message) },
    marker: 25,
    floatStreams: new Set(),
    call: assert.fail,
  });
  const opened = view.openMedia({ id: 'cam', label: 'Camera' }, 'video');
  assert.deepEqual(posted, [
    { type: 'openMedia', streamId: 'cam', title: 'Camera', mode: 'video', time: 25 },
  ]);
  assert.deepEqual([...view.floatStreams], ['cam']);
  await opened;
});

function cursorFixture() {
  const requests = [];
  const tracks = new Map(['a', 'b'].map(id => [id, { ids: [id] }]));
  const view = Object.assign(Object.create(Viewer.prototype), {
    sessionId: 7, start: 0, span: 100, marker: 5, flags: { labels: true, cursor: true, snap: false },
    activeSignal: 'a', names: new Map([[1, 'xy']]),
    signalMap: new Map(['a', 'b'].map(id => [id, { graphType: 1 }])),
    hoverTrack: tracks.get('a'), markerValues: new Map(), signalModes: new Map(),
    call(method, params) {
      return new Promise((resolve, reject) => requests.push({ method, params, resolve, reject }));
    },
    queueDraw() {}, setStatus: assert.fail,
  });
  function paint() {
    const result = {};
    const ctx = {
      fillRect(x) { if (this.fillStyle === '#f46764') result.pointer = x; },
      measureText: () => ({ width: 1 }),
      fillText(text, x) { result.label = [text, x]; },
    };
    view.drawCursors(ctx, 100, 30, view.hoverTrack);
    return result;
  }
  function move(time, id = 'a', snap = false) {
    view.hover = time;
    view.hoverTrack = tracks.get(id);
    view.pointerShiftKey = snap;
    return view.cursorReadout(id, time);
  }
  return { view, requests, move, label: () => paint().label, redLine: () => paint().pointer };
}

test('keys and transition buttons step the selected signal from the marker in both profiles', async () => {
  for (const sds of [false, true]) {
    const { view, requests } = cursorFixture();
    Object.assign(view, {
      sds, hover: 90, visibleIds: () => ['stream'], setMarker(time) { this.marker = time; },
    });
    view.setSelection('stream', 'b', 'b');
    function key(key) {
      view.keydown({ key, target: { closest: () => null }, preventDefault() {} });
    }
    async function reply(method, params, result) {
      assert.equal(requests.length, 1);
      const request = requests.shift();
      assert.deepEqual([request.method, request.params], [method, params]);
      request.resolve(result);
      await Promise.resolve();
    }
    key('ArrowRight');
    await reply('transition', { signalId: 'b', time: 5, mode: 'next' }, { time: 7 });
    view.action('nextEdge');
    await reply('transition', { signalId: 'b', time: 7, mode: 'next' }, { time: 9 });
    key('ArrowLeft');
    await reply('transition', { signalId: 'b', time: 9, mode: 'previous' }, { time: 7 });
    view.action('prevEdge');
    await reply('transition', { signalId: 'b', time: 7, mode: 'previous' }, null);
    assert.equal(view.marker, 7);
    view.action('next');
    await reply('navigate', { streamIds: ['stream'], time: 7, mode: 'next' }, { time: 100 });
    view.action('prev');
    view.setSelection('stream', 'a', 'a');
    await reply('navigate', { streamIds: ['stream'], time: 100, mode: 'previous' }, { time: 0 });
    assert.equal(view.marker, 0);
    view.setSelection('stream', 'b', 'b');
    view.marker = undefined;
    view.start = 4;
    key('ArrowRight');
    view.setSelection('stream', 'a', 'a');
    await reply('transition', { signalId: 'b', time: 4, mode: 'next' }, { time: 8 });
    assert.equal(view.marker, undefined);
    view.signalMap.set('derived', { view: true, inputs: ['a', 'b'] });
    for (const id of [undefined, 'derived']) {
      view.setSelection('stream', id, id);
      key('ArrowRight');
      view.action('prevEdge');
      assert.equal(requests.length, 0);
    }
  }
});

test('pointer Snap follows its hovered channel independent of selection and retires the old channel', async () => {
  const { view, requests, move, redLine } = cursorFixture();
  const old = move(10, 'b', true);
  assert.deepEqual(requests[0].params, { signalId: 'b', time: 10, mode: 'snap' });
  assert.equal(redLine(), undefined);
  requests[0].resolve({ time: 8 });
  await Promise.resolve();
  assert.equal(redLine(), 8);
  assert.deepEqual(requests[1].params, { signalId: 'b', time: 8 });
  view.setSelection('stream', undefined, undefined);
  assert.equal(redLine(), 8);
  assert.equal(requests.length, 2);
  const next = move(10, 'a', true);
  assert.equal(redLine(), undefined);
  assert.deepEqual(requests[2].params, { signalId: 'a', time: 10, mode: 'snap' });
  requests[1].resolve({ time: 8, value: 80 });
  await old;
  requests[2].resolve({ time: 12 });
  await Promise.resolve();
  assert.equal(redLine(), 12, 'the first hit on the new channel has no previous-channel hysteresis');
  assert.deepEqual(requests[3].params, { signalId: 'a', time: 12 });
  requests[3].resolve({ time: 12, value: 120 });
  await next;
  await move(10, null, true); // Ruler or empty space has no source channel.
  assert.equal(redLine(), undefined);
  assert.equal(requests.length, 4);
  view.updatePointerSnap(false);
  assert.equal(redLine(), 10);
});

test('Shift pointer crosses a five percent margin on either side of the transition midpoint', async () => {
  const { requests, move, redLine, label } = cursorFixture();
  let previous;
  for (const [time, candidate, expected] of [
    [40, 40, 40], [50.9, 60, 40], [51.1, 60, 60], [49.1, 40, 60], [48.9, 40, 40], [46, null, 40],
  ]) {
    const done = move(time, 'a', true);
    assert.equal(redLine(), previous, 'hold the previous transition while the backend is busy');
    const edge = requests.shift();
    assert.equal(edge.method, 'transition');
    edge.resolve(candidate === null ? null : { time: candidate });
    await Promise.resolve();
    assert.equal(redLine(), expected, 'draw only a confirmed transition');
    if (expected !== previous) assert.equal(label(), undefined, 'wait for the value at the new position');
    const sample = requests.shift();
    assert.deepEqual(sample.params, { signalId: 'a', time: expected });
    sample.resolve({ value: expected });
    await done;
    previous = expected;
  }
});

test('moving cursor dispatches immediately, paints completed samples, and skips intermediate pending positions', async t => {
  t.mock.method(globalThis, 'setTimeout', () => assert.fail('cursor used a window timer'));
  const { view, requests, move, label } = cursorFixture();
  const done = move(10);
  assert.deepEqual(requests[0].params, { signalId: 'a', time: 10 });
  move(20);
  move(30);
  assert.equal(requests.length, 1);
  requests[0].resolve({ time: 4, value: 12 });
  await Promise.resolve();
  assert.deepEqual(label(), ['12', 15]); // Latest observation at 4, queried at 10.
  assert.equal(view.hover, 30);
  assert.deepEqual(requests[1].params, { signalId: 'a', time: 30 });
  move(40);
  requests[1].resolve(null);
  await Promise.resolve();
  assert.deepEqual(label(), ['X', 35]);
  assert.equal(requests[2].params.time, 40);
  view.markerValues.set('a', { time: 1, value: { value: 2 } });
  requests[2].resolve({ time: 39, value: 30 });
  await done;
  assert.deepEqual(label(), ['30', 45], 'old marker is excluded from the difference');
  view.markerValues.set('a', { time: 5, value: { value: 2 } });
  assert.deepEqual(label(), ['30   Δ 28', 45]);
});

test('snap and late pointer replies cannot pull the moving line back or revive a retired label', async () => {
  const { view, requests, move, label, redLine } = cursorFixture();
  const initial = move(10, 'a', true);
  requests.shift().resolve({ time: 7 });
  await Promise.resolve();
  requests.shift().resolve({ time: 7, value: 3 });
  await initial;
  const old = move(30, 'a', true);
  move(12, 'a', true);
  requests.shift().resolve({ time: 25 });
  await Promise.resolve();
  assert.equal(redLine(), 7, 'the latest movement is back below the switching threshold');
  const held = requests.shift();
  assert.equal(held.params.time, 7);
  held.resolve({ time: 7, value: 3 });
  await Promise.resolve();
  assert.deepEqual(label(), ['3', 12]);
  const pending = requests.shift();
  assert.equal(pending.params.time, 12);
  view.updatePointerSnap(false);
  assert.equal(redLine(), 12);
  const raw = requests.shift();
  assert.equal(raw.method, 'cursor');
  const other = move(25, 'b');
  const next = requests.shift();
  assert.equal(next.params.signalId, 'b');
  pending.resolve({ time: 17 });
  raw.resolve({ time: 12, value: 9 });
  await old;
  assert.equal(requests.length, 0);
  assert.equal(label(), undefined);
  view.clearTimelineHover();
  next.resolve({ time: 25, value: 42 });
  await other;
  assert.equal(view.pointerLookup, null);
  assert.equal(view.hover, null);
});

test('Shift-click applies the pointer hysteresis and places the marker on a confirmed transition', async () => {
  const { v, surface, event, calls, track } = viewerFixture();
  const requests = [];
  track.ids = ['wave'];
  v.names.set(1, 'xy');
  v.signalMap.set('wave', { graphType: 1 });
  v.signalMap.set('selected', { graphType: 1 });
  v.activeSignal = 'selected';
  v.call = (method, params) => new Promise(resolve => requests.push({ method, params, resolve }));
  const click = (x = 200, area = 'filmstrip') => {
    surface.pointerdown(event(area, x));
    v.finish({ ...event(area, x), type: 'pointerup', shiftKey: true });
  };
  click();
  assert.deepEqual(calls, []);
  assert.deepEqual(requests[0].params, { signalId: 'wave', mode: 'snap', time: 200 });
  requests[0].resolve(null);
  await Promise.resolve();
  assert.deepEqual(calls, []);
  click();
  requests[1].resolve({ time: 180 });
  await Promise.resolve();
  assert.deepEqual(calls, [['marker', 180]]);
  v.pointerLookup = { signalId: 'wave', snapping: true, snappedTime: 180 };
  click();
  requests[2].resolve({ time: 220 });
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), ['marker', 180]);
  click(202);
  requests[3].resolve({ time: 220 });
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), ['marker', 220]);
  click();
  click(200, 'background');
  assert.equal(requests.length, 5);
  requests[4].resolve({ time: 230 });
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), ['marker', 220]);
});

test('a zoom preview picks the overlaid channel nearest to the painted slope', () => {
  const { v, track } = viewerFixture();
  track.ids = ['flat', 'ramp'];
  track.canvas.clientHeight = 100;
  v.names.set(1, 'xy');
  Object.assign(v, { w: 10, span: 10, start: 0, scales: new Map(), panels: new Map(), blocks: new Map() });
  for (const id of track.ids) {
    v.signalMap.set(id, { graphType: 1 });
    const pts = id === 'flat' ? [{ x: 0, next: 1000 }] : [{ x: 0, next: 0 }, { x: 8, arrival: 3000, next: 3000 }];
    v.blocks.set(id, { min: 0, max: 4095, t0: 0, dt: 1, width: 10, continuesRight: true,
      projection: { start: 0, dt: 1, steps: true, pts } });
  }
  const { pixel } = v.waveformScale(v.blocks.get('ramp'), 'ramp', 100);
  const laneTop = track.canvas.getBoundingClientRect().top;
  assert.equal(v.snapSignalAt(track, 4, laneTop + pixel(1500)), 'ramp');
  assert.equal(v.snapSignalAt(track, 4, laneTop + pixel(1000)), 'flat');
});

test('overlaid channels snap to the nearest painted waveform and ignore an old reply', async () => {
  const { v, surface, event, track, calls } = viewerFixture();
  const requests = [];
  track.ids = ['left', 'right'];
  track.canvas.clientHeight = 100;
  v.names.set(1, 'xy');
  const blocks = new Map([['left', 3071], ['right', 1024]].map(([id, next]) => [
    id, { min: 0, max: 4, t0: 0, dt: 2, width: 500, continuesRight: true,
      projection: { start: 0, dt: 2, steps: true, pts: [{ x: 0, next }] } },
  ]));
  Object.assign(v, {
    sessionId: 7, w: 500, activeSignal: 'left', blocks, scales: new Map(), panels: new Map(),
    trackRanges: () => [],
    call(method, params) {
      return new Promise(resolve => requests.push({ method, params, resolve }));
    },
  });
  for (const id of track.ids) v.signalMap.set(id, { graphType: 1 });
  const move = clientY => surface.pointermove({ ...event('filmstrip', 200), shiftKey: true, clientY });
  move(90);
  move(49);
  assert.deepEqual(requests.slice(0, 2).map(request => request.params.signalId), ['right', 'left']);
  requests[0].resolve({ time: 180 });
  await Promise.resolve();
  assert.equal(v.pointerLookup.snappedTime, undefined);
  requests[1].resolve({ time: 210 });
  await Promise.resolve();
  assert.equal(v.pointerLookup.snappedTime, 210);
  assert.deepEqual(requests[2].params, { signalId: 'left', time: 210 });
  requests[2].resolve({ value: 3 });
  await Promise.resolve();
  const click = { ...event('filmstrip', 200), shiftKey: true, clientY: 90 };
  surface.pointerdown(click);
  v.finish({ ...click, type: 'pointerup' });
  assert.deepEqual(requests[3].params, { signalId: 'right', mode: 'snap', time: 200 });
  requests[3].resolve({ time: 190 });
  await Promise.resolve();
  assert.deepEqual(calls, [['marker', 190]], 'the click cannot use the transition from the other channel');
});

test('marker value lookups send the latest position in the same task ahead of sidebar inspection', async t => {
  t.mock.method(globalThis, 'setTimeout', () => assert.fail('marker used a window timer'));
  const { view, requests } = cursorFixture();
  Object.assign(view, { tracks: [{ ids: ['a'] }], names: new Map([[1, 'xy']]),
    signalMap: new Map([['a', {graphType: 1}]]), panels: new Map([['s', {st: {id: 's'}}]]),
    queueInspection(id, time) { requests.push({ method: 'inspect', params: { id, time } }); },
  });
  view.inspect();
  view.marker = 15;
  view.inspect();
  await Promise.resolve();
  assert.deepEqual(requests.map(r => [r.method, r.params.time]), [['cursor', 15], ['inspect', 15]]);
  view.marker = 20;
  view.inspect();
  requests[0].resolve({ time: 15, value: 1 });
  await Promise.resolve();
  assert.equal(view.markerValues.has('a'), false);
  requests[2].resolve({ time: 19, value: 2 });
  await Promise.resolve();
  assert.deepEqual(view.markerValues.get('a'), { time: 20, value: { time: 19, value: 2 } });
});
