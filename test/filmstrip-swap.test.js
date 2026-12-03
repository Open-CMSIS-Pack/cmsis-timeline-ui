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
const { GraphEncoderRegistry } = require('../examples/backends/viewer-backend/protocol');

const id = 'camera';
const src = (label) => 'data:image/png;base64,' + Buffer.from(label).toString('base64');
const crop = (label, x, width = 4) => ({ src: src(label), x, width, height: 10, time: x });

function fixture(t) {
  const images = [];
  const nativeImage = global.Image;
  class DelayedImage {
    constructor() {
      images.push(this);
    }
    decode() {
      return Promise.resolve();
    }
    removeAttribute() {
      this.cancelled = true;
    }
  }
  global.Image = DelayedImage;
  t.after(() => {
    if (nativeImage === undefined) delete global.Image;
    else global.Image = nativeImage;
  });
  const view = Object.assign(Object.create(Viewer.prototype), {
    sessionId: 1, revision: 1, start: 0, span: 250, w: 250,
    blocks: new Map(), pendingFilmstrips: new Map(), requests: new Map(),
    activeSignals: new Map(), names: new Map([[4, 'filmstrip']]), queueDraw() {},
  });
  const track = { canvas: { clientHeight: 10 }, filmHits: [] };
  const encoder = new GraphEncoderRegistry();
  let requestId = 0;
  function response(items) {
    const signal = { traceId: 1, signalId: id, graphType: 4 };
    const req = {
      sessionId: view.sessionId, requestId: ++requestId, viewportRevision: view.revision,
      t0: view.start, dt: view.span / view.w, width: view.w, traces: [signal], rangeScopeIds: [],
      targets: new Map([[1, signal]]), scopes: new Map(), done: new Set(),
    };
    view.requests.set(req.requestId, req);
    view.activeSignals.set(id, req.requestId);
    const bytes = encoder.encode(req, signal, 1, { items });
    return () => view.binary(bytes.buffer);
  }
  function paint() {
    view.publishFilmstrips();
    track.filmHits.length = 0;
    const painted = [];
    const ctx = { drawImage(image, sx, sy, sw, sh, x) { painted.push([image.src, x]); } };
    const block = view.blocks.get(id);
    if (block) view.drawItems(ctx, block, id, view.w, 10, {}, 'filmstrip', track);
    return painted;
  }
  return {
    view, images, response, paint,
    hit: (time) => view.filmHit(track, time, 1),
    image: (label) => images.findLast((img) => img.src === src(label)),
  };
}

test('filmstrip paints the first raster progressively and swaps a decoded replacement in one paint', async (t) => {
  const { view, response, paint, hit, image } = fixture(t);
  response([crop('a', 1), crop('b', 9)])();
  await image('a').onload();
  assert.deepEqual(paint(), [[src('a'), 1]]);
  assert.equal(hit(9), false);
  await image('b').onload();
  assert.equal(paint().length, 2);
  view.span /= 2;
  view.revision++;
  response([crop('c', 2), crop('d', 8)])();
  await image('c').onload();
  assert.deepEqual(paint(), [[src('a'), 2], [src('b'), 18]]);
  assert.equal(hit(1).time, 1);
  await image('d').onload();
  assert.equal(hit(1).time, 1);
  assert.deepEqual(paint(), [[src('c'), 4], [src('d'), 16]]);
  assert.equal(hit(1), false);
  assert.equal(hit(2).time, 2);
  response([])();
  assert.equal(hit(2).time, 2);
  assert.deepEqual(paint(), []);
  assert.equal(hit(2), false);
});

test('a failed crop leaves no clickable frame and an entirely failed replacement preserves the displayed raster', async (t) => {
  const { response, paint, hit, image } = fixture(t);
  response([crop('old', 0)])();
  await image('old').onload();
  paint();
  response([crop('broken', 3), crop('new', 9)])();
  image('broken').onerror();
  await image('new').onload();
  assert.deepEqual(paint(), [[src('new'), 9]]);
  assert.equal(hit(3), false);
  assert.equal(hit(9).src, src('new'));
  response([crop('broken-again', 10)])();
  image('broken-again').onerror();
  assert.deepEqual(paint(), [[src('new'), 9]]);
});

test('rapid zoom rejects late empty results and abandoned decodes without replacing painted frames', async (t) => {
  const { view, response, paint, hit, image } = fixture(t);
  response([crop('old', 1)])();
  await image('old').onload();
  paint();
  response([crop('slow', 2)])();
  const decode = image('slow').onload();
  const lateEmpty = response([]);
  view.revision++;
  lateEmpty();
  assert.deepEqual(paint(), [[src('old'), 1]]);
  assert.equal(image('slow').cancelled, true);
  response([crop('new', 3)])();
  await image('new').onload();
  await decode;
  assert.equal(hit(1).src, src('old'));
  assert.deepEqual(paint(), [[src('new'), 3]]);
  response([])();
  assert.deepEqual(paint(), []);
});

test('a dense visible strip pins every decoded crop across redraws and reuses it in a new raster', async (t) => {
  const { images, view, response, paint } = fixture(t);
  const items = Array.from({ length: 200 }, (_, x) => crop(String(x), x, 1));
  response(items)();
  assert.equal(images.length, 200);
  await Promise.all(images.map((img) => img.onload()));
  for (let i = 0; i < 3; i++) assert.equal(paint().length, 200);
  view.revision++;
  response(items)();
  assert.equal(paint().length, 200);
  assert.equal(images.length, 200);
});
