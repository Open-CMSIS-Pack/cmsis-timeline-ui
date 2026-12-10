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
const { Viewer } = require('../viewer');

const signalColour = '#17b890';
const overflowColour = '#f14c4c';
const clippingColour = '#f0a347';

// At a height of 30 pixels, these sixteen evenly spaced 12-bit levels are
// exactly one pixel apart. Level 0 lands at row 22 and level 15 at row 7.
function single(x, value) {
  const y = value * 273;
  return { x, low: y, high: y, next: y, single: true, clip: 0 };
}

function aggregate(x, low, high, next, overflow = false) {
  return { x, low: low * 273, high: high * 273, next: next * 273, single: false, overflow, clip: 0 };
}

function paint(points, options) {
  const { width, dt = 1, start = 0, cachedPan = false, sourceWidth = width * dt, mode, dpr = 1 } = options;
  const block = options.block ?? { min: 0, max: 4095, t0: 0, dt: 1, width: sourceWidth, revision: 1,
    continuesRight: options.continuesRight === true, points };
  const strokes = options.strokes ?? [];
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    start,
    w: width,
    span: width * dt,
    timeSlotHighlights: options.timeSlotHighlights ?? new Map(),
    revision: cachedPan || dt !== block.dt ? 2 : 1,
    signalMap: new Map([['trace', { streamId: 'sensor' }]]),
    panels: new Map(),
    scales: new Map(),
    drawModes: new Map([['trace', mode]]),
    colours: new Map([['trace', signalColour]]),
    flags: { labels: false },
  });
  const columns = Array.from({ length: width }, () => new Map());
  let segments, cursor, dash = [];
  const ctx = {
    lineWidth: 1,
    lineCap: 'butt',
    lineDashOffset: 0,
    getTransform() {
      return { a: dpr, d: dpr, b: 0, c: 0, e: 0, f: 0 };
    },
    setLineDash(pattern) {
      if (pattern.length) assert.deepEqual(pattern, [4, 3]);
      dash = [...pattern];
    },
    fillText(text, x, y) {
      options.labels?.push([text, x, y, this.fillStyle]);
    },
    fillRect(x, y, w, h) {
      options.rects?.push([x, y, w, h, this.fillStyle]);
      for (let col = Math.max(0, x); col < Math.min(width, x + w); ++col)
        for (let row = y; row < y + h; ++row) columns[col].set(22 - row, this.fillStyle);
    },
    beginPath() {
      segments = [];
      cursor = undefined;
    },
    moveTo(x, y) {
      cursor = [x, y];
    },
    lineTo(x, y) {
      segments.push([...cursor, x, y]);
      cursor = [x, y];
    },
    stroke() {
      assert.equal(this.lineWidth, 1);
      assert.equal(this.lineCap, 'butt');
      const run = { colour: this.strokeStyle, segments: [...segments] };
      if (dash.length) Object.assign(run, { dash, offset: this.lineDashOffset });
      strokes.push(run);
      const visible = (distance) => !dash.length || (distance + this.lineDashOffset) % 7 < 4;
      for (const [x1, y1, x2, y2] of segments) {
        if (x1 === x2) {
          const col = x1 - 0.5;
          assert.ok(Number.isInteger(col) && Number.isInteger(y1) && Number.isInteger(y2));
          for (let row = Math.min(y1, y2); row < Math.max(y1, y2); ++row) {
            if (visible(Math.abs(row + 0.5 - y1))) columns[col]?.set(22 - row, this.strokeStyle);
          }
        } else if (y1 === y2 && Number.isInteger(x1) && Number.isInteger(x2)) {
          const row = y1 - 0.5;
          assert.ok(Number.isInteger(row));
          for (let col = Math.min(x1, x2); col < Math.max(x1, x2); ++col) {
            if (visible(Math.abs(col + 0.5 - x1))) columns[col]?.set(22 - row, this.strokeStyle);
          }
        } else {
          for (let col = Math.max(0, Math.ceil(x1 - 0.5)); col <= Math.min(width - 1, x2 - 0.5); col++) {
            const row = Math.round(y1 - 0.5 + (y2 - y1) * ((col + 0.5 - x1) / (x2 - x1)));
            columns[col].set(22 - row, this.strokeStyle);
          }
        }
      }
    },
  };
  viewer.drawXY(ctx, block, 'trace', width, 30, options.palette || {}, options.track ?? { st: { id: 'sensor' }, ids: ['trace'] });
  return columns;
}

function levels(columns) {
  return columns.map((col) => [...col.keys()].sort((a, b) => a - b));
}

test('XY scale limits use the theme foreground while cursor readouts are hidden', () => {
  const labels = [];
  const palette = { font: 'sans-serif', text: '#333333', muted: '#767676' };
  const block = { min: -60, max: 80, t0: 0, dt: 1, width: 2, points: [single(0, 3)] };
  paint(block.points, { block, width: block.width, labels, palette });
  assert.deepEqual(labels, [['80', 3, 10, palette.text], ['-60', 3, 27, palette.text]]);
});

test('a selected timeslot preserves waveform and warning pixels in both draw modes', () => {
  const points = [single(0, 5), single(4, 7), aggregate(6, 3, 8, 6, true),
    { ...aggregate(9, 2, 8, 8), clip: 1 | 8 | 32 }, single(17, 5)];
  for (const dpr of [1, 1.25, 2]) {
    for (const mode of ['Steps', 'Discrete']) {
      const options = { width: 19, mode, dpr };
      const base = paint(points, options);
      const timeSlotHighlights = new Map([['sensor', { scopeId: 4, time: 2, end: 15 }]]);
      assert.deepEqual(paint(points, { ...options, timeSlotHighlights }), base);
    }
  }
});

test('adjacent single values join vertically at the new column in either direction', () => {
  const columns = paint([single(1, 2), single(2, 5), single(3, 1), single(4, 1)], { width: 6 });
  assert.deepEqual(levels(columns), [[], [2], [2, 3, 4, 5], [1, 2, 3, 4, 5], [1], []]);
});

test('one stroke batches one vertical per occupied column and a single hold across a gap', () => {
  const strokes = [];
  paint([single(0, 3), single(1, 6), aggregate(4, 2, 7, 5), single(5, 5)], { width: 6, strokes });
  assert.deepEqual(strokes, [
    {
      colour: signalColour,
      segments: [
        [0.5, 19, 0.5, 20],
        [1.5, 16, 1.5, 20],
        [2, 16.5, 4, 16.5],
        [4.5, 15, 4.5, 21],
        [5.5, 17, 5.5, 18],
      ],
    },
  ]);
});

test('Discrete mode draws only the current point at each occupied column', () => {
  const columns = paint([single(-1, 12), single(1, 2), single(2, 9), aggregate(4, 3, 5, 6)], {
    width: 6,
    mode: 'Discrete',
  });
  assert.deepEqual(levels(columns), [[], [2], [9], [], [3, 4, 5, 6], []]);
});

test('switching between Discrete and Steps redraws the same cached block with the matching vertical bounds', () => {
  const points = [single(-1, 9), single(1, 2), single(2, 5), single(4, 4)];
  const block = { min: 0, max: 4095, t0: 0, dt: 1, width: 5, revision: 1, points };
  const draw = (mode) => levels(paint(points, { block, width: 5, mode }));
  const discrete = [[], [2], [5], [], [4]];
  assert.deepEqual(draw('Discrete'), discrete);
  assert.deepEqual(draw('Steps'), [[9], [2, 3, 4, 5, 6, 7, 8, 9], [2, 3, 4, 5], [5], [4, 5]]);
  assert.deepEqual(draw('Discrete'), discrete);
});

test('the current stroke includes both holds and both extrema, and its overflow colour ends at the next point', () => {
  const strokes = [];
  const columns = paint(
    [aggregate(0, 2, 5, 3), aggregate(3, 5, 7, 9, true), aggregate(6, 2, 4, 1), aggregate(8, 0, 5, 2)],
    { width: 10, strokes },
  );
  assert.deepEqual(strokes.map(s => s.colour), [signalColour, overflowColour, signalColour]);
  assert.deepEqual(levels(columns), [
    [2, 3, 4, 5],
    [3],
    [3],
    [3, 4, 5, 6, 7, 8, 9],
    [9],
    [9],
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1],
    [0, 1, 2, 3, 4, 5],
    [],
  ]);
  for (const [x, col] of columns.entries())
    assert.deepEqual([...new Set(col.values())], x === 9 ? [] : [x >= 3 && x < 6 ? overflowColour : signalColour]);
});

test('clipped endpoints and dashed holds retain their colours across overflow and back to normal', () => {
  const strokes = [];
  const points = [
    { ...aggregate(1, 0, 15, 15), clip: 1 | 8 | 32 },
    { ...single(12, 0), overflow: true, clip: 16 },
    single(15, 4),
  ];
  const columns = paint(points, { width: 16, strokes });
  assert.deepEqual(columns, paint(points, { width: 16, dpr: 1.25 }));
  assert.deepEqual(
    strokes.map((s) => s.colour),
    [signalColour, clippingColour, clippingColour, overflowColour, signalColour, clippingColour],
  );
  assert.deepEqual(strokes[2], { colour: clippingColour, dash: [4, 3], offset: 2, segments: [[2, 7.5, 12, 7.5]] });
  const coloursAt = (x) => Array.from({ length: 16 }, (_, level) => columns[x].get(level));
  assert.deepEqual(coloursAt(1), [clippingColour, ...Array(14).fill(signalColour), clippingColour]);
  for (const x of [2, 3, 7, 8, 9, 10]) assert.deepEqual([...columns[x]], [[15, clippingColour]]);
  for (const x of [0, 4, 5, 6, 11]) assert.equal(columns[x].size, 0);
  assert.deepEqual(coloursAt(12), Array(16).fill(overflowColour));
  for (const x of [13, 14]) assert.deepEqual([...columns[x]], [[0, overflowColour]]);
  assert.deepEqual(coloursAt(15).slice(0, 5), [clippingColour, ...Array(4).fill(signalColour)]);
});

test('fractional DPR paints the same coloured segments with rectangles, and integer DPR batches paths', () => {
  const points = [
    single(-1, 15),
    single(1, 3),
    aggregate(4, 2, 8, 5, true),
    single(5, 4),
  ];
  const pathsAtTwo = [], rectsAtTwo = [], pathsAtFraction = [], rectsAtFraction = [];
  const integer = paint(points, { width: 7, dpr: 2, strokes: pathsAtTwo, rects: rectsAtTwo });
  const fractional = paint(points, { width: 7, dpr: 1.25, strokes: pathsAtFraction, rects: rectsAtFraction });
  assert.deepEqual(fractional, integer);
  assert.equal(pathsAtFraction.length, 0);
  assert.equal(rectsAtTwo.length, 0);
  assert.ok(rectsAtFraction.length > 0);
  assert.equal(rectsAtFraction.length, pathsAtTwo.reduce((total, path) => total + path.segments.length, 0));
});

test('a left carry connects to the first sample and spans an empty viewport only with a confirmed successor', () => {
  assert.deepEqual(levels(paint([single(-1, 4), single(2, 1)], { width: 4 })), [[4], [4], [1, 2, 3, 4], []]);
  assert.deepEqual(levels(paint([single(-1, 4)], { width: 4 })), [[], [], [], []]);
  assert.deepEqual(levels(paint([single(-1, 4)], { width: 4, continuesRight: true })), [[4], [4], [4], [4]]);
});

test('a confirmed hold stays inside its source raster during cached pans and zooms', () => {
  const opts = { width: 5, sourceWidth: 4, cachedPan: true, continuesRight: true };
  assert.deepEqual(levels(paint([single(2, 4)], { ...opts, start: 1 })), [[], [4], [4], [], []]);
  assert.deepEqual(levels(paint([single(-1, 4)], { ...opts, start: -1, dt: 0.5 })), [[], [], [4], [4], [4]]);
  assert.deepEqual(levels(paint([single(-1, 4)], { ...opts, start: -1, mode: 'Discrete' })), [[], [], [], [], []]);
});

test('a pending pan connects to the nearest cached predecessor and stops at the last cached point', () => {
  const columns = paint([single(1, 0), single(4, 5), single(7, 2)], {
    width: 6,
    start: 5,
    cachedPan: true,
    sourceWidth: 12,
  });
  assert.deepEqual(levels(columns), [[5], [5], [2, 3, 4, 5], [], [], []]);
});

test('a cached zoom combines the raw column extrema and connects the following column to its last next', () => {
  const columns = paint([single(0, 3), single(2, 9), aggregate(3, 4, 8, 5), single(4, 7)], {
    width: 4,
    dt: 2,
  });
  assert.deepEqual(levels(columns), [[3], [3, 4, 5, 6, 7, 8, 9], [5, 6, 7], []]);
});

test('a cached column retains intermediate holds on both sides of the reported extrema', () => {
  const columns = paint(
    [single(0, 3), aggregate(3, 6, 9, 12), aggregate(4, 7, 8, 1), aggregate(5, 4, 8, 5), single(6, 8)],
    { width: 3, dt: 3 },
  );
  assert.deepEqual(levels(columns), [[3], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [5, 6, 7, 8]]);
});

test('zoom previews ramp to the exit in either direction and a fine reply restores exact steps', () => {
  const coarse = [aggregate(0, 1, 8, 8), aggregate(1, 1, 8, 1)];
  const options = { width: 18, sourceWidth: 3, dt: 1 / 8 };
  const expected = [[1], [2], [3], [4], [5], [6], [7], [8], [8], [7], [6], [5], [4], [3], [2], [1], [], []];
  for (const dpr of [1, 1.25]) assert.deepEqual(levels(paint(coarse, { ...options, dpr })), expected);
  assert.deepEqual(levels(paint(coarse, { ...options, width: 5, start: 5 / 8 })), expected.slice(5, 10));
  const discrete = paint(coarse, { ...options, mode: 'Discrete' });
  const extrema = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(levels(discrete), expected.map((_, x) => x === 0 || x === 8 ? extrema : []));
  const fine = { min: 0, max: 4095, t0: 0, dt: options.dt, width: 18, revision: 1,
    points: [single(0, 1), single(2, 8), single(4, 1)] };
  assert.deepEqual(levels(paint(fine.points, { ...options, block: fine })).slice(0, 6),
    [[1], [1], [1, 2, 3, 4, 5, 6, 7, 8], [8], [1, 2, 3, 4, 5, 6, 7, 8], []]);
});

test('only visible cached zoom geometry marks a lane and uses the subdued preview colour', () => {
  const points = [aggregate(0, 1, 8, 8)];
  function draw(dt, start = 0) {
    const track = { ids: ['trace'], zoomPreview: false };
    const strokes = [];
    paint(points, { width: 8, sourceWidth: 1, start, dt, dpr: 1.25, strokes, track });
    return { track, strokes };
  }
  const preview = draw(1 / 8);
  assert.equal(preview.track.zoomPreview, true);
  assert.ok(preview.strokes.some(run => run.colour.includes('65%') &&
    run.segments.some(([x1, y1, x2, y2]) => x1 !== x2 && y1 !== y2)));
  assert.equal(draw(1).track.zoomPreview, false);
  assert.equal(draw(1 / 8, 4).track.zoomPreview, false);
});

test('a zoom preview uses the carry, visits both extrema and holds the exit across a gap', () => {
  const points = [single(-1, 7), aggregate(0, 2, 9, 5, true), single(2, 5)];
  const options = { width: 28, sourceWidth: 3, dt: 1 / 13 };
  const columns = paint(points, options);
  // The shorter path is 7 -> 9 -> 2 -> 5, travelling 2 + 7 + 3 levels in 12 pixels.
  for (const [x, values] of [[0, [7]], [2, [9]], [9, [2]], [12, [5]], [25, [5]], [26, [5]]])
    assert.deepEqual([...columns[x].keys()].sort((a, b) => a - b), values);
  assert.equal(columns[12].get(5), overflowColour);
  assert.equal(columns[25].get(5), overflowColour);
  assert.equal(columns[26].get(5), `color-mix(in srgb, ${signalColour} 65%, transparent)`);
  assert.equal(columns[27].size, 0);
});

test('a narrow zoom preview retains coincident extrema, a separate exit and clipping flags', () => {
  const points = [{ ...aggregate(0, 0, 4, 15), clip: 1 | 32 }];
  const columns = paint(points, { width: 4, dt: 0.5, continuesRight: true });
  assert.equal(columns[0].get(0), clippingColour);
  assert.ok(columns[0].has(4));
  assert.equal(columns[1].get(15), clippingColour);
  assert.equal(columns[2].get(15), clippingColour);
});

test('zoom previews retain peaks and troughs outside both neighbouring exits', () => {
  for (const [incoming, min, max, next, turn] of [[2, 10, 14, 3, 14], [13, 1, 5, 12, 1]]) {
    const points = [single(-1, incoming), aggregate(0, min, max, next), single(2, next)];
    const options = { width: 26, dt: 1 / 24, sourceWidth: 3 };
    const columns = levels(paint(points, options));
    assert.deepEqual(columns[0], [incoming]);
    assert.ok(columns[12].includes(turn));
    assert.ok(columns.flat().includes(min) && columns.flat().includes(max));
    assert.ok(columns[23].includes(next));
    assert.deepEqual(columns.slice(24), [[next], [next]]);
    assert.deepEqual(levels(paint(points, { ...options, width: 5, start: 10 / 24 })), columns.slice(10, 15));
  }
  const aroundEqualExits = [single(-1, 6), aggregate(0, 0, 15, 6)];
  const both = levels(paint(aroundEqualExits, { width: 32, dt: 1 / 31 }));
  assert.deepEqual([both[0], both[6], both[21], both[30], both[31]], [[6], [0], [15], [6], []]);
});
