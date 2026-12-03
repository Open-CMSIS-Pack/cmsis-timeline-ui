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
const { Viewer } = require('../packages/viewer-ui');
const { frameRaster, visibleCrop } = require('../examples/backends/viewer-backend/filmstrip');

function timeline(items, start, span, laneHeight, dpr = 1) {
  const src = 'data:image/png;base64,eA==';
  const block = {
    type: 4, t0: 0, dt: 1,
    items: items.map((item) => ({ ...item, src })),
    filmImages: new Map([[src, { image: {}, state: 'ready' }]]),
  };
  const track = { ids: ['frame'], st: { kind: 'image' }, canvas: { clientHeight: laneHeight } };
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    blocks: new Map([['frame', block]]),
    names: new Map([[4, 'filmstrip']]),
    start,
    span,
    w: 100,
  });
  const rects = [];
  const context = {
    getTransform: () => ({ a: dpr }),
    drawImage: (_, sx, sy, sw, sh, x, y, w, h) => rects.push({ sx, sy, sw, sh, x, y, w, h }),
  };
  viewer.drawItems(context, block, 'frame', 100, laneHeight, {}, 'filmstrip', track);
  return { rects, hit: (time, y) => viewer.filmHit(track, time, y) };
}

test('cached filmstrip zoom keeps bitmap proportions and its clickable extent', () => {
  const { rects, hit } = timeline([{ x: 10, time: 10, width: 40, height: 30 }], 0, 50, 30);
  assert.deepEqual(rects, [{ sx: 0, sy: 0, sw: 40, sh: 30, x: 20, y: 0, w: 40, h: 30 }]);
  assert.ok(hit(10, 0));
  assert.ok(hit(10, 29));
  assert.equal(hit(10, 30), false);
  assert.equal(hit(30, 15), false);
});

test('cached filmstrip retains a left crop offset and clips overlap without squeezing pixels', () => {
  const { rects, hit } = timeline(
    [
      { x: 0, time: -6, width: 14, height: 10 },
      { x: 14, time: 14, width: 20, height: 10 },
    ],
    -10,
    200,
    10,
  );
  assert.deepEqual(
    rects.map(({ sw, sh, x, w, h }) => [sw, sh, x, w, h]),
    [
      [4, 10, 8, 4, 10],
      [20, 10, 12, 20, 10],
    ],
  );
  assert.equal(hit(0, 5), false);
  assert.equal(hit(6, 5).time, -6);
  assert.equal(hit(14, 5).time, 14);
});

test('native image crops scale to the new lane height while preserving their source pixels', () => {
  const cropped = {
    x: 10,
    time: 10,
    width: 30,
    height: 40,
    sourceX: 0.25,
    sourceWidth: 1.5,
    sourceHeight: 2,
  };
  const { rects, hit } = timeline([cropped], 0, 100, 80);
  assert.deepEqual(rects, [{ sx: 0.25, sy: 0, sw: 1.5, sh: 2, x: 10, y: 0, w: 60, h: 80 }]);
  assert.ok(hit(69, 79));
  assert.equal(hit(70, 79), false);
});

test('two real guard columns cover a cached zoom seam while natural frame gaps stay empty', () => {
  const raster = frameRaster({ width: 32, height: 10 }, { height: 10, acceptSourceRect: true, filmGuard: 2 });
  const first = visibleCrop(raster, 2, 16, 100);
  assert.equal(first.item.width, 14);
  assert.equal(first.item.guardRight, 2);
  assert.equal(first.width, 16);
  const items = [{ ...first.item, time: 2.1 }, { x: 16, width: 32, height: 10, time: 16.99 }];
  for (const dpr of [0.75, 1, 1.25, 1.5, 1.75, 2, 3]) {
    const { rects, hit } = timeline(items, 0, 100 / 1.06, 10, dpr);
    assert.equal(rects[0].sw, 16);
    assert.equal(rects[0].x + rects[0].w, rects[1].x);
    assert.ok(Math.abs(rects[1].x * dpr - Math.round(rects[1].x * dpr)) < 1e-9);
    assert.equal(hit((rects[1].x - 0.01) / 1.06, 4).time, 2.1);
    assert.equal(hit((rects[1].x + 0.01) / 1.06, 4).time, 16.99);
  }
  const one = timeline([{ ...items[0], guardRight: 1 }, items[1]], 0, 100 / 1.06, 10);
  assert.equal(one.rects[1].x - one.rects[0].x - one.rects[0].w, 1);
  const whole = visibleCrop(raster, 2, 50, 100);
  assert.equal(whole.width, 32);
  assert.equal(whole.item.guardRight, undefined);
  assert.equal(timeline([{ ...whole.item, time: 2 }, { x: 50, time: 50, width: 32, height: 10 }],
    0, 100, 10).hit(40, 4), false);
});

test('a legacy crop without a time field opens at the painted frame anchor', () => {
  const { hit } = timeline([{ x: 12, width: 9, height: 10 }], 0, 100, 10);
  assert.equal(hit(17, 5).time, 12);
});

test('inspection requests track the visible sidebar preview size and skip image pixels when hidden', async () => {
  const button = { clientWidth: 100, clientHeight: 70 };
  const panel = { st: { id: 'camera', kind: 'image' }, thumb: { parentElement: button } };
  const requests = [];
  const view = Object.assign(Object.create(Viewer.prototype), {
    panels: new Map([['camera', panel]]),
    marker: 1000,
    inspectGen: 1,
    detailJobs: new Map(),
    details: new Map(),
    call: async (method, params) => {
      requests.push([method, params]);
      return null;
    },
    updateDetail() {},
    statusLayout() {},
    queueDraw() {},
  });
  view.sizeVideoPreview(panel, true);
  view.sizeVideoPreview(panel, true);
  await new Promise(setImmediate);
  assert.deepEqual(requests.splice(0), [
    ['inspect', { streamId: 'camera', time: 1000, previewSize: { width: 100, height: 70 } }],
  ]);
  button.clientWidth = 50;
  view.sizeVideoPreview(panel, true);
  await new Promise(setImmediate);
  assert.deepEqual(requests.splice(0), [
    ['inspect', { streamId: 'camera', time: 1000, previewSize: { width: 50, height: 70 } }],
  ]);
  view.sizeVideoPreview(panel, false);
  view.queueInspection('camera', 1001, 1);
  assert.deepEqual(requests, [['inspect', { streamId: 'camera', time: 1001, includeImage: false }]]);
});
