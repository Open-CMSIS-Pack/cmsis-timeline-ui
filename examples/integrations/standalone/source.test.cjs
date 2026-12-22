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

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openSource } = require('./source.cjs');

function raster(t0, dt, width) {
  return openSource().viewport({ signalId: 'temperature' }, { t0, dt, width }, new AbortController());
}

test('a viewport between samples holds the previous temperature across the entire raster', () => {
  // The first two samples are at 0 and 0.1 seconds.
  assert.deepEqual(raster(0.025, 0.0001, 500), {
    points: [{ x: -1, min: 20, max: 20, next: 20 }],
    continuesRight: true,
  });
});

test('the last sample at the exclusive right edge authorizes continuation', () => {
  const result = raster(9.85, 0.001, 150);
  assert.equal(result.continuesRight, true);
  assert.deepEqual(result.points.map(point => point.x), [-1, 50]);
});

test('a viewport just after the final observation has no carry', () => {
  assert.deepEqual(raster(10.01, 0.1, 10), { points: [], continuesRight: false });
});
