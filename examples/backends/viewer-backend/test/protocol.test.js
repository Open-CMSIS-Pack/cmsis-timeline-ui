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
const { encodeXY, encodeRanges, validateViewport } = require('../protocol');

const req = {
  type: 'viewport',
  version: '1.0',
  sourceId: 'capture-1',
  sessionId: 7,
  requestId: 42,
  viewportRevision: 3,
  start: 1000,
  end: 1060,
  t0: 1000,
  dt: 10,
  width: 6,
  rangeScopeIds: [5],
  traces: [
    {
      signalId: 'voltage',
      traceId: 11,
      graphType: 1,
      height: 48,
      scale: { mode: 'fixed', min: 0, max: 4095 },
    },
    {
      signalId: 'current',
      traceId: 12,
      graphType: 1,
      height: 64,
      scale: { mode: 'fixed', min: 0, max: 4095 },
    },
  ],
};
const hex = (text) => Buffer.from(text.replace(/\s/g, ''), 'hex');

test('interoperable bytes match both XyGraph 1.0 conformance blocks and the empty scope', () => {
  validateViewport(req, 7, 'capture-1');
  const current = encodeXY(req, req.traces[1], 9, {
    points: [
      { x: 1, min: 512, max: 3072, next: 2048, overflow: true },
      { x: 4, min: 1024, max: 1024, next: 1024 },
    ],
  });
  const voltage = encodeXY(req, req.traces[0], 9, {
    points: [
      { x: -1, min: 256, max: 256, next: 256 },
      { x: 2, min: 512, max: 512, next: 512 },
    ],
  });
  assert.deepEqual(
    Buffer.from(current),
    hex(
      '4E000000400001000100010007000000 2A0000000C0000000300000009000000 ' +
        '0000000000408F400000000000002440 00000000000000000000000000FEAF40 ' +
        '0200009200AC00B810C005000084',
    ),
  );
  assert.deepEqual(
    Buffer.from(voltage),
    hex(
      '48000000400001000100010007000000 2A0000000B0000000300000009000000 ' +
        '0000000000408F400000000000002440 00000000000000000000000000FEAF40 ' +
        '0000008103000082',
    ),
  );
  assert.deepEqual(
    Buffer.from(encodeRanges(req, 5, 9, [])),
    hex('30000000300001000000020007000000 2A000000050000000300000009000000 0000000000408F400000000000002440'),
  );
});

test('rejects duplicate IDs, unordered columns, malformed carries and invalid clipping flags', () => {
  assert.throws(() => validateViewport({ ...req, rangeScopeIds: [5, 5] }, 7, 'capture-1'));
  const bad = [
    { x: 1, min: 1, max: 1, next: 1 },
    { x: 0, min: 1, max: 1, next: 1 },
  ];
  assert.throws(() => encodeXY(req, req.traces[0], 9, { points: bad }));
  assert.throws(() => encodeXY(req, req.traces[0], 9, { points: [{ x: -1, min: 1, max: 2, next: 1 }] }));
  assert.throws(() => encodeXY(req, req.traces[0], 9, { points: [{ x: -1, min: 1, max: 1, next: 2 }] }));
  assert.throws(() => encodeXY(req, req.traces[0], 9, { points: [{ x: 0, min: 2, max: 1, next: 3 }] }));
  assert.throws(() => encodeRanges(req, 5, 9, [{ x1: 1, x2: 0, what: 2 }]));
});

test('keeps a distinct outgoing hold when the reported extrema coincide and includes it in auto-scale', () => {
  const points = [
    { x: 0, min: 7, max: 7, next: 4 },
    { x: 1, min: 7, max: 12, next: 20 },
  ];
  const fixed = Buffer.from(encodeXY(req, req.traces[0], 9, { points }));
  assert.deepEqual(fixed.subarray(64), hex('0100 0790 07A0 04B0 0200 0790 0CA0 14B0'));
  const auto = Buffer.from(encodeXY(req, { ...req.traces[0], scale: { mode: 'auto' } }, 9, { points }));
  assert.equal(auto.readDoubleLE(48), 4);
  assert.equal(auto.readDoubleLE(56), 20);
});

test('controls XY normalization, compact singleton runs, signed cycles, clipping and empty auto scales', () => {
  const trace = { ...req.traces[0], scale: { mode: 'fixed', min: 0, max: 1 } };
  const block = Buffer.from(
    encodeXY(req, trace, 1, {
      points: [
        { x: 0, min: 0.5, max: 0.5, next: 0.5, cycles: -1n },
        { x: 1, min: 1, max: 1.5, next: 1.2 },
      ],
    }),
  );
  const words = Array.from({ length: (block.length - 64) / 2 }, (_, i) => block.readUInt16LE(64 + i * 2));
  assert.deepEqual(
    words,
    [1, 0x8800, 0xc026, 0xdfff, 0xdfff, 0xdfff, 0xdfff, 0xdfff, 0xd00f, 0x8fff, 0xc031, 0xd028],
  );
  const empty = Buffer.from(encodeXY(req, { ...trace, scale: { mode: 'auto' } }, 1, { points: [] }));
  assert.equal(empty.length, 64);
  assert.equal(empty.readDoubleLE(48), 0);
  assert.equal(empty.readDoubleLE(56), 0);
});
